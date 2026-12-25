import load from './helpers/load-ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

class ResponseStub {
  constructor(
    public body: unknown,
    init: ResponseInit,
  ) {
    Object.assign(this, init);
  }
  static next() {
    return { status: 200 };
  }
  static json(body: unknown, init: ResponseInit = {}) {
    return { body, status: init.status || 200 };
  }
}
const next = { NextResponse: ResponseStub };
function request(path = '/api/send', authorization?: string, method = 'POST', origin?: string) {
  return {
    nextUrl: new URL('https://reachflow.example' + path),
    method,
    headers: new Map([
      ['authorization', authorization],
      ['origin', origin],
    ]),
  };
}

test('operator access fails closed and rejects invalid credentials', async () => {
  const noConfig = load('backend/src/proxy.ts', { 'next/server': next });
  assert.equal((await noConfig.proxy(request())).status, 503);
  const pages = load('frontend/src/proxy.ts', { 'next/server': next }, { BACKEND_URL: 'https://api.example.invalid' }, {
    fetch: async () => new Response(null, { status: 503 }),
  });
  assert.equal((await pages.proxy(request('/', undefined, 'GET'))).status, 200);
  assert.equal((await pages.proxy(request('/', undefined, 'POST'))).status, 503);
  assert.equal((await noConfig.proxy(request('/ui/config', undefined, 'GET'))).status, 200);
  assert.equal((await noConfig.proxy(request('/ui/context', undefined, 'GET'))).status, 503);
  assert.equal((await noConfig.proxy(request('/app', undefined, 'GET'))).status, 503);
  assert.equal((await noConfig.proxy(request('/', undefined, 'POST'))).status, 503);
  const { proxy } = load(
    'backend/src/proxy.ts',
    { 'next/server': next },
    { APP_AUTH_USER: 'operator', APP_AUTH_PASSWORD: 'test-password' },
  );
  assert.equal((await proxy(request())).status, 401);
  assert.equal(
    (await proxy(request('/api/send', 'Basic ' + Buffer.from('operator:wrong').toString('base64')))).status,
    401,
  );
  const auth = 'Basic ' + Buffer.from('operator:test-password').toString('base64');
  assert.equal((await proxy(request('/api/send', auth))).status, 200);
  assert.equal((await proxy(request('/api/send', auth, 'POST', 'https://untrusted.example'))).status, 403);
  assert.equal((await proxy(request('/api/trk/reply'))).status, 401);
  const crossSite = request('/api/trk/reply', auth, 'GET');
  crossSite.headers.set('sec-fetch-site', 'cross-site');
  assert.equal((await proxy(crossSite)).status, 403);
  crossSite.headers.set('sec-fetch-site', 'same-site');
  assert.equal((await proxy(crossSite)).status, 403);
  crossSite.headers.set('sec-fetch-site', 'same-origin');
  assert.equal((await proxy(crossSite)).status, 200);
  assert.equal((await proxy(request('/api/trk/open', undefined, 'GET'))).status, 200);
});

test('user mode rejects Basic credentials, isolates legacy routes and enforces origin', async () => {
  const env = {
    AUTH_MODE: 'users',
    PERSISTENCE_MODE: 'postgres',
    AUTH_URL: 'https://reachflow.example',
    APP_AUTH_USER: 'operator',
    APP_AUTH_PASSWORD: 'test-password',
  };
  const basic = 'Basic ' + Buffer.from('operator:test-password').toString('base64');
  let signedIn = false;
  const context = {
    requireUserSession: async () => {
      if (!signedIn) throw new Error('No session');
      return { user: { emailVerified: true } };
    },
  };
  const { proxy } = load('backend/src/proxy.ts', { 'next/server': next, '@/lib/auth/context': context }, env);
  assert.equal((await proxy(request('/api/send', basic))).status, 401);
  signedIn = true;
  assert.equal((await proxy(request('/api/fetch-recipients', undefined, 'GET'))).status, 403);
  assert.equal((await proxy(request('/api/sheets/meta', undefined, 'GET'))).status, 403);
  assert.equal(
    (await proxy(request('/api/send', undefined, 'POST', 'https://attacker.example'))).status,
    403,
  );
  assert.equal(
    (await proxy(request('/api/send', undefined, 'POST', 'https://reachflow.example'))).status,
    200,
  );
  const safe = await proxy(request('/api/smtp-config', undefined, 'GET'));
  assert.equal(safe.status, 200);
  assert.equal(safe.body.configured, false);
  assert.equal(JSON.stringify(safe.body).includes('operator'), false);
  const invalid = load(
    'backend/src/proxy.ts',
    { 'next/server': next },
    { AUTH_MODE: 'users', PERSISTENCE_MODE: 'sheets' },
  );
  assert.equal((await invalid.proxy(request())).status, 503);
});

test('SNS verification rejects untrusted topics and certificate hosts without network', async () => {
  let requests = 0;
  const topic = 'arn:aws:sns:us-east-1:123456789012:reachflow-events';
  const { verifySnsSignature } = load(
    'src/lib/sns-validator.ts',
    {},
    { AWS_SNS_TOPIC_ARNS: topic },
    {
      fetch: async () => {
        requests++;
        throw new Error('Network forbidden');
      },
    },
  );
  assert.equal(await verifySnsSignature({ TopicArn: 'untrusted' }), false);
  assert.equal(
    await verifySnsSignature({
      TopicArn: topic,
      Type: 'Notification',
      SigningCertURL: 'https://attacker.example/cert.pem',
    }),
    false,
  );
  assert.equal(requests, 0);
});

test('SNS verifies signed payloads and rejects tampering with mocked certificate fetch', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const topic = 'arn:aws:sns:us-east-1:123456789012:reachflow-events';
  const message: Record<string, string> = {
    Type: 'Notification',
    Message: '{}',
    MessageId: 'test-id',
    Timestamp: new Date().toISOString(),
    TopicArn: topic,
    SigningCertURL: 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test.pem',
    SignatureVersion: '2',
  };
  const canonical = ['Message', 'MessageId', 'Timestamp', 'TopicArn', 'Type']
    .map((key) => key + '\n' + message[key] + '\n')
    .join('');
  message.Signature = crypto.sign('RSA-SHA256', Buffer.from(canonical), privateKey).toString('base64');
  const { verifySnsSignature } = load(
    'src/lib/sns-validator.ts',
    {},
    { AWS_SNS_TOPIC_ARNS: topic },
    {
      fetch: async () => ({ ok: true, text: async () => publicKey.export({ type: 'spki', format: 'pem' }) }),
    },
  );
  assert.equal(await verifySnsSignature(message), true);
  assert.equal(await verifySnsSignature({ ...message, Message: 'tampered' }), false);
});

test('recipient suppression recognizes imported sheet flags', () => {
  const { isSuppressed } = load('src/lib/input-validation.ts');
  for (const field of ['suppressed', 'bounced', 'complaint', 'unsubscribed']) {
    assert.equal(isSuppressed({ [field]: 'TRUE' }), true);
    assert.equal(isSuppressed({ [field]: 'false' }), false);
  }
});

test('SQS payload excludes legacy SMTP credentials even from untyped callers', async () => {
  let submitted: { MessageBody: string } | undefined;
  const sdk = {
    SQSClient: class {
      async send(command: { input: { MessageBody: string } }) {
        submitted = command.input;
      }
    },
    SendMessageCommand: class {
      constructor(public input: unknown) {}
    },
  };
  const { enqueueCampaignJob } = load(
    'src/lib/sqs.ts',
    { '@aws-sdk/client-sqs': sdk },
    { AWS_SQS_QUEUE_URL: 'https://sqs.example/queue' },
  );
  const result = await enqueueCampaignJob({
    campaignId: 'test',
    subject: 'test',
    htmlContent: '<p>test</p>',
    recipients: [],
    emailProvider: 'smtp',
    fromAddress: 'sender@example.com',
    smtpConfig: { pass: 'must-never-be-queued' },
  });
  assert.equal(result.success, true);
  assert.ok(submitted);
  assert.equal(submitted.MessageBody.includes('must-never-be-queued'), false);
  assert.equal(Object.hasOwn(JSON.parse(submitted.MessageBody), 'smtpConfig'), false);
});

test('bounded request text counts actual bytes, including split Unicode and chunked bodies', async () => {
  const { boundedText } = load('src/lib/auth/body.ts', {}, {}, { TextDecoder });
  function incoming(parts: Uint8Array[], length?: string) {
    return {
      headers: new Headers(length ? { 'content-length': length } : {}),
      body: new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }),
    };
  }
  const bytes = Buffer.from('X\u20ac');
  assert.equal(await boundedText(incoming([bytes.subarray(0, 2), bytes.subarray(2)]), 4), 'X\u20ac');
  assert.equal(await boundedText(incoming([bytes, Buffer.from('Y')]), 4), null);
  assert.equal(await boundedText(incoming([bytes], '4'), 3), null);
  assert.equal(await boundedText(incoming([bytes], '40'), 4), null);
  assert.equal(await boundedText(incoming([]), 4), '');
  await assert.rejects(boundedText(incoming([Uint8Array.of(255)]), 4));
});

test('request reader cancels a stream at the ceiling and releases the lock', async () => {
  const { boundedText } = load('src/lib/auth/body.ts', {}, {}, { TextDecoder });
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(8));
    },
    cancel() {
      canceled = true;
    },
  });
  assert.equal(await boundedText({ headers: new Headers(), body }, 8), null);
  assert.equal(canceled, true);
  assert.equal(body.locked, false);
});
