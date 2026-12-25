import test from 'node:test';
import assert from 'node:assert/strict';
import load from './helpers/load-ts';
class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit) {
    return new Response(JSON.stringify(body), { ...init, headers: { 'Content-Type': 'application/json' } });
  }
}
const baseEnv = {
  TRACKING_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
  NEXT_PUBLIC_BASE_URL: 'https://reachflow.example',
  EMAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_USER: 'sender@example.com',
  SMTP_PASS: 'test-only-password',
};
const validBody = {
  recipients: [{ email: 'recipient@example.com', firstName: '$& Alex' }],
  subject: 'Hello',
  htmlContent: '<p>Hello {{firstName}}</p><a href="https://example.com/">Details</a>',
};
function fixture(
  env: Record<string, string> = baseEnv,
  send: (message: { html: string }) => Promise<{ success: boolean }> = async () => ({ success: true }),
) {
  const state = { created: 0, closed: 0, sent: [] as { html: string }[], queued: [] as object[] };
  const dependencies = {
    'next/server': { NextResponse },
    '@/lib/sheets': {
      createCampaignJob: async () => {},
      updateCampaignJobStatus: async () => {},
      getRecipientsFromSheet: async () => {
        throw new Error('Network forbidden');
      },
    },
    '@/lib/sqs': {
      enqueueCampaignJob: async (job: object) => {
        state.queued.push(job);
        return { success: true };
      },
    },
    '@/lib/email-providers': {
      createEmailProvider: () => {
        state.created++;
        return {
          send: async (message: { html: string }) => {
            state.sent.push(message);
            return send(message);
          },
          close: async () => {
            state.closed++;
          },
        };
      },
    },
  };
  return { route: load('backend/src/app/api/send/route.ts', dependencies, env), state };
}
function request(body: unknown) {
  return new Request('https://reachflow.example/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('send validates runtime request fields before constructing a provider', async () => {
  const { route, state } = fixture();
  for (const body of [
    null,
    { ...validBody, recipients: [null] },
    { ...validBody, subject: 42 },
    { ...validBody, recipients: [{ email: 42 }] },
    { ...validBody, smtpConfig: { host: 'smtp.example.com', user: 'a', pass: 'b', port: -1 } },
  ]) {
    assert.equal((await route.POST(request(body))).status, 400);
  }
  assert.equal(state.created, 0);
});

test('send fails closed when tracking is unconfigured and never sends suppressed recipients', async () => {
  const missing = fixture({ ...baseEnv, TRACKING_SIGNING_SECRET: '' });
  assert.equal((await missing.route.POST(request(validBody))).status, 503);
  assert.equal(missing.state.created, 0);
  const suppressed = fixture();
  assert.equal(
    (
      await suppressed.route.POST(
        request({ ...validBody, recipients: [{ email: 'recipient@example.com', suppressed: 'TRUE' }] }),
      )
    ).status,
    400,
  );
  assert.equal(suppressed.state.created, 0);
});

test('mock SMTP retains literal personalization, signed tracking, and provider cleanup', async () => {
  const { route, state } = fixture();
  const response = await route.POST(request(validBody));
  assert.equal(response.status, 200);
  assert.equal(state.sent.length, 1);
  assert.ok(state.sent[0].html.includes('$& Alex'));
  assert.ok(state.sent[0].html.includes('sig='));
  assert.equal(state.closed, 1);
});

test('mock provider failures still close resources and hide exception details', async () => {
  const { route, state } = fixture(baseEnv, async () => {
    throw new Error('secret-provider-diagnostic');
  });
  const response = await route.POST(request(validBody));
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.equal(body.includes('secret-provider-diagnostic'), false);
  assert.equal(state.closed, 1);
});

test('mock asynchronous send queues metadata without SMTP credentials', async () => {
  const { route, state } = fixture({ ...baseEnv, AWS_SQS_QUEUE_URL: 'https://sqs.example/queue' });
  assert.equal((await route.POST(request(validBody))).status, 200);
  assert.equal(state.created, 0);
  assert.equal(state.queued.length, 1);
  assert.equal(JSON.stringify(state.queued).includes('test-only-password'), false);
  assert.equal(Object.hasOwn(state.queued[0], 'smtpConfig'), false);
});

test('cron endpoints reject absent/invalid secrets before integration access', async () => {
  const dependencies = {
    'next/server': { NextResponse },
    googleapis: { google: {} },
    '@/lib/sheets': {},
    '@/lib/email-providers': {},
  };
  for (const file of ['backend/src/app/api/cron/check-replies/route.ts', 'backend/src/app/api/cron/followups/route.ts']) {
    for (const env of [{}, { CRON_SECRET_TOKEN: 'expected-test-secret' }]) {
      const route = load(file, dependencies, env);
      const req = request({});
      assert.equal((await route.GET(req)).status, 401);
      assert.equal((await route.POST(req)).status, 401);
    }
  }
});
