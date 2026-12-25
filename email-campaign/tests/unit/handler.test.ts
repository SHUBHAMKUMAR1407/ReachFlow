import { createProvider } from '../../mail';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type { CampaignJob } from '../../../src/lib/sqs';
import type { EmailMessage } from '../../../src/lib/email-providers/types';
import {
  lambda_handler,
  suppressed,
  processCampaign,
  personalize,
  dispatchDurable,
} from '../../lambda_processor/handler';
import { followUpDue, conversationStatus, initialHtml, parseCampaign } from '../../email_sender/app';
import {
  createTrackingUrl,
  verifyTrackingParameters,
  addTrackingViewLink,
  wrapTrackingLinks,
  appendTrackingPixel,
  decodeAttribute,
  assertTrackingConfigured,
} from '../../../src/lib/tracking';

const job: CampaignJob = {
  campaignId: 'mock',
  recipients: [{ email: 'a@example.com' }, { email: 'b@example.com' }],
  subject: 'Example',
  htmlContent: '<body>Hello {{name}}</body>',
  emailProvider: 'smtp',
  fromAddress: 'sender@example.com',
  trackingSheetId: 'sheet_123456789',
};

function fixture(checks: (boolean | Error)[] = [], success = true) {
  const sent: EmailMessage[] = [];
  const changes: Record<string, unknown>[] = [];
  const io = {
    suppressed: async () => {
      const check = checks.shift();
      if (check instanceof Error) throw check;
      return check ?? false;
    },
    createProvider: () => ({
      send: async (message: EmailMessage) => {
        sent.push(message);
        return { success, error: 'private server response' };
      },
    }),
    setId: async () => true,
    update: async (_sheet: unknown, _id: string, fields: Record<string, unknown>) => {
      changes.push(fields);
      return true;
    },
    updateMaster: async () => {},
    status: async () => true,
  };
  return { sent, changes, io };
}

const original = process.env;
test.beforeEach(() => {
  process.env = {
    NODE_ENV: 'test',
    NEXT_PUBLIC_BASE_URL: 'https://app.example.com',
    TRACKING_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
    PERSISTENCE_MODE: 'postgres',
    REACHFLOW_APP_URL: 'https://app.example.com',
    WORKER_SECRET_TOKEN: 'test-worker-secret',
  };
});
test.afterEach(() => {
  process.env = original;
});

test('personalization treats regex keys and backslashes as literal text', () => {
  const name = String.raw`C:\new\1$&`;
  assert.equal(personalize('{{first.name}} {{FIRST.NAME}}', { 'first.name': name }), name + ' ' + name);
});

test('queued flags skip reads, missing sheets fail closed and current flags take precedence', async () => {
  const [recipient] = job.recipients;
  const sheet = { id: 'sheet_123456789', name: 'Sheet1' };
  assert.ok(await suppressed({ ...recipient, suppressed: 'TRUE' }, { id: '', name: 'Sheet1' }));
  await assert.rejects(suppressed(recipient, { id: '', name: 'Sheet1' }));
  await assert.rejects(
    suppressed(recipient, sheet, async () => {
      throw Error('Offline');
    }),
  );
  assert.ok(await suppressed(recipient, sheet, async () => [['email']]));
  const row = [recipient.email, ...Array(17).fill('')];
  const read = async () => [['email'], row];
  assert.equal(await suppressed(recipient, sheet, read), false);
  for (const index of [11, 13, 14, 17]) {
    row[index] = index === 17 ? 'Unsubscribed' : 'TRUE';
    assert.equal(await suppressed(recipient, sheet, read), true);
    row[index] = '';
  }
});

test('preflight and tracking errors occur before any delivery', async () => {
  const { io, sent } = fixture([false, new Error('Offline')]);
  await assert.rejects(processCampaign(job, io));
  process.env.TRACKING_SIGNING_SECRET = '';
  await assert.rejects(processCampaign(job, io));
  assert.equal(sent.length, 0);
});

test('preflight skips, last-minute suppression and late lookup failure cannot replay sent messages', async () => {
  for (const checks of [
    [true, false, false],
    [false, false, false, true],
    [false, false, false, new Error('Offline')],
  ]) {
    const { io, sent } = fixture(checks);
    const counts = await processCampaign(job, io);
    assert.equal(counts.sent, 1);
    assert.equal(sent.length, 1);
    assert.equal(counts.failed + counts.suppressed, 1);
  }
});

test('SMTP requires environment credentials, supports both TLS modes and never accepts queue credentials', async () => {
  assert.throws(() => createProvider('smtp'));
  Object.assign(process.env, {
    SMTP_HOST: 'smtp.example.com',
    SMTP_USER: 'sender@example.com',
    SMTP_PASS: 'fixture',
  });
  for (const port of ['465', '587']) {
    process.env.SMTP_PORT = port;
    const provider = createProvider('smtp');
    const options = Reflect.get(provider, 'transporter').options;
    assert.equal(options.secure, port === '465');
    assert.equal(options.requireTLS, port !== '465');
    assert.equal(options.auth.user, 'sender@example.com');
    await provider.close?.();
  }
  const { io } = fixture([], false);
  const result = await processCampaign({ ...job, ...{ smtpConfig: { pass: 'private' } } }, io);
  assert.equal(result.failed, 2);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('SMTP acceptance enables follow-ups, SES delivery stays pending until SNS', async () => {
  for (const emailProvider of ['smtp', 'ses'] as const) {
    const { io, changes, sent } = fixture();
    assert.equal((await processCampaign({ ...job, emailProvider }, io)).sent, 2);
    assert.equal(changes.length, 2);
    for (const change of changes) {
      if (emailProvider === 'ses') assert.deepEqual(change, { status: 'Sent' });
      else {
        assert.equal(change.delivered, true);
        assert.match(String(change.deliveredAt), /Z$/);
      }
    }
    assert.match(sent[0].html, /api\/trk\/open/);
  }
});

test('durable dispatch sends only the ID and version over authenticated HTTPS', async (t) => {
  const message = { version: 2, jobId: randomUUID() };
  const http = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://app.example.com/api/internal/email-jobs/process');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-worker-secret');
    assert.deepEqual(JSON.parse(String(init.body)), message);
    return new Response(null, { status: 200 });
  });
  for (const mode of ['sheets', 'postgres']) {
    process.env.PERSISTENCE_MODE = mode;
    assert.equal((await lambda_handler({ Records: [{ body: JSON.stringify(message) }] })).statusCode, 200);
  }
  assert.equal(http.mock.callCount(), 2);
});

test('SQS invalid inputs, legacy postgres jobs, redirects and timeouts retry with generic errors', async (t) => {
  const message = { version: 2, jobId: randomUUID() };
  const invoke = (body: string) => lambda_handler({ Records: [{ body }] });
  let status = 302;
  const http = t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw new Error('private network details');
    return new Response('private response', { status });
  });
  for (const body of [
    '{invalid',
    'null',
    '[]',
    '{}',
    JSON.stringify(job),
    JSON.stringify({ ...message, password: 'private' }),
    JSON.stringify({ version: 2, jobId: 123 }),
    JSON.stringify({ version: 2, jobId: 'invalid' }),
  ]) {
    await assert.rejects(invoke(body), /^Error: Campaign processing failed$/);
  }
  assert.equal(http.mock.callCount(), 0);
  for (status of [301, 302, 307, 403, 503, 0]) {
    await assert.rejects(invoke(JSON.stringify(message)), /^Error: Campaign processing failed$/);
  }
  assert.equal(http.mock.callCount(), 6);
  process.env.PERSISTENCE_MODE = 'sheets';
  await assert.rejects(invoke(JSON.stringify(message)), /Campaign processing failed/);
  assert.equal(http.mock.callCount(), 7);
});

test('invalid worker origins and tokens never initiate a request', async (t) => {
  const http = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request');
  });
  const message = { version: 2, jobId: randomUUID() };
  for (const host of [
    '',
    'http://example.org',
    'https://user@app.example.org',
    'https://app.example.org:bad',
    'https://app.example.org/path',
    'https://app.example.org?key=x',
    'https://app.example.org#fragment',
    'https://app.example.org\n',
    'https://app.example.org\\other',
  ]) {
    process.env.REACHFLOW_APP_URL = host;
    await assert.rejects(dispatchDurable(message), /configuration/);
  }
  process.env.REACHFLOW_APP_URL = 'https://app.example.org';
  for (const secret of ['', 'secret\r\nInjected: value']) {
    process.env.WORKER_SECRET_TOKEN = secret;
    await assert.rejects(dispatchDurable(message), /configuration/);
  }
  assert.equal(http.mock.callCount(), 0);
});

test('worker uses the same signed tracking contract as the application', () => {
  // The application requires a sheet ID with at least ten characters.
  assert.throws(
    () =>
      createTrackingUrl(
        'click',
        'email-123',
        'sheet-456',
        'Résumé & Sales',
        'https://example.com/a?x=%2F&name=Zoë',
      ),
    /Invalid tracking/,
  );
  const unicode = new URL(
    createTrackingUrl(
      'click',
      'email-123',
      'sheet-456789',
      'Résumé & Sales',
      'https://example.com/a?x=%2F&name=Zoë',
    ),
  );
  assert.equal(unicode.searchParams.get('url'), 'https://example.com/a?x=%2F&name=Zo\u00eb');
  assert.ok(verifyTrackingParameters('click', unicode.searchParams));
  const target = 'https://example.com/path?hello=world&other=%25';
  const params = new URL(createTrackingUrl('click', 'message-123', 'sheet_123456789', 'Outreach', target))
    .searchParams;
  assert.equal(params.get('sig'), '453920a836ee93a5fdebfc2957e7ffd20bd2e8400bf92e204fd046140bfcd2ab');
  assert.equal(params.get('url'), target);
  const decoded = new URL(
    decodeAttribute(
      /href="([^"]+)"/.exec(
        wrapTrackingLinks('<a href="https://example.com/?a=%2F&amp;b=Zo\u00eb">Go</a>', 'id'),
      )![1],
    ),
  );
  assert.equal(decoded.searchParams.get('url'), 'https://example.com/?a=%2F&b=Zo\u00eb');
  assert.ok(verifyTrackingParameters('click', decoded.searchParams));
  const pixel = appendTrackingPixel('<body></body>', 'message&123');
  assert.ok(pixel.includes('&amp;'));
  const htmlParams = (html: string) =>
    new URL(decodeAttribute(/(?:href|src)="([^"]+)"/.exec(html)![1])).searchParams;
  assert.equal(htmlParams(pixel).get('sheetName'), 'Sheet1');
  assert.ok(verifyTrackingParameters('open', htmlParams(pixel)));
  assert.equal(htmlParams(addTrackingViewLink('', 'id')).get('url'), 'https://app.example.com');
  for (const link of [
    'javascript:alert(1)',
    'data:text/plain,x',
    '//example.org',
    '/relative',
    'https://user:pass@example.com',
    'mailto:x@example.com',
    '#anchor',
  ]) {
    const html = '<a href="' + link + '">Go</a>';
    assert.equal(wrapTrackingLinks(html, 'id'), html);
  }
  process.env.TRACKING_SIGNING_SECRET = '\u00e9'.repeat(16);
  assert.doesNotThrow(assertTrackingConfigured);
  process.env.TRACKING_SIGNING_SECRET = 'x'.repeat(31);
  assert.throws(assertTrackingConfigured);
  for (const base of ['', 'ftp://example.com', 'https://user:pass@app.example.com']) {
    process.env.TRACKING_SIGNING_SECRET = 'x'.repeat(32);
    process.env.NEXT_PUBLIC_BASE_URL = base;
    assert.throws(assertTrackingConfigured);
  }
});

test('legacy sender keeps personalization, configuration allowlist and two-day follow-up limits', () => {
  const config = parseCampaign(
    JSON.stringify({
      spreadsheet_id: 'sheet_123456789',
      subject: 'Hello',
      html_content: '{{FIRST_NAME}} at {{COMPANY_NAME}}',
      smtp_pass: 'private',
      run_now: true,
    }),
  );
  assert.ok(!JSON.stringify(config).includes('private'));
  assert.equal(initialHtml(config.html_content, ['Example', 'Jo']), 'Jo at Example');
  const row = ['Company', 'Jo', 'person@example.com', 'Role', 'Y', '2026-01-01', '', '', '0', '', ''];
  assert.equal(followUpDue(row, '2026-01-02'), false);
  assert.equal(followUpDue(row, '2026-01-03'), true);
  for (const status of ['Unsubscribed', 'AI Responded', 'Manual Reply Sent']) {
    row[10] = status;
    assert.equal(followUpDue(row, '2026-01-05'), false);
  }
  row[8] = '4';
  row[10] = '';
  assert.equal(followUpDue(row, '2026-01-05'), false);
  assert.equal(conversationStatus(row), 'Max Follow-ups Reached');
});
