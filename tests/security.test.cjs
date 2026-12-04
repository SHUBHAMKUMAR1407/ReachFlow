const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');

function load(file, dependencies = {}, env = {}, extras = {}) {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports, require: name => dependencies[name] || (name === '@/lib/auth/mode' ? load('src/lib/auth/mode.ts', {}, env) : require(name)),
    process: { env }, Buffer, URL, AbortSignal, console, ...extras,
  }, { filename: file });
  return exports;
}

class ResponseStub {
  constructor(body, init) { this.body = body; Object.assign(this, init); }
  static next() { return { status: 200 }; }
  static json(body, init = {}) { return { body, status: init.status || 200 }; }
}
const next = { NextResponse: ResponseStub };
function request(path = '/api/send', authorization, method = 'POST', origin) {
  return { nextUrl: new URL('https://reachflow.example' + path), method,
    headers: new Map([['authorization', authorization], ['origin', origin]]) };
}

test('operator access fails closed and rejects invalid credentials', async () => {
  const noConfig = load('src/proxy.ts', { 'next/server': next });
  assert.equal((await noConfig.proxy(request())).status, 503);
  const { proxy } = load('src/proxy.ts', { 'next/server': next }, { APP_AUTH_USER: 'operator', APP_AUTH_PASSWORD: 'test-password' });
  assert.equal((await proxy(request())).status, 401);
  assert.equal((await proxy(request('/api/send', 'Basic ' + Buffer.from('operator:wrong').toString('base64')))).status, 401);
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
  const env = { AUTH_MODE: 'users', PERSISTENCE_MODE: 'postgres', AUTH_URL: 'https://reachflow.example', APP_AUTH_USER: 'operator', APP_AUTH_PASSWORD: 'test-password' };
  const basic = 'Basic ' + Buffer.from('operator:test-password').toString('base64');
  let signedIn = false;
  const context = { requireUserSession: async () => { if (!signedIn) throw new Error('No session'); return { user: { emailVerified: true } }; } };
  const { proxy } = load('src/proxy.ts', { 'next/server': next, '@/lib/auth/context': context }, env);
  assert.equal((await proxy(request('/api/send', basic))).status, 401);
  signedIn = true;
  assert.equal((await proxy(request('/api/fetch-recipients', undefined, 'GET'))).status, 403);
  assert.equal((await proxy(request('/api/sheets/meta', undefined, 'GET'))).status, 403);
  assert.equal((await proxy(request('/api/send', undefined, 'POST', 'https://attacker.example'))).status, 403);
  assert.equal((await proxy(request('/api/send', undefined, 'POST', 'https://reachflow.example'))).status, 200);
  const safe = await proxy(request('/api/smtp-config', undefined, 'GET'));
  assert.equal(safe.status, 200);
  assert.equal(safe.body.configured, false);
  assert.equal(JSON.stringify(safe.body).includes('operator'), false);
  const invalid = load('src/proxy.ts', { 'next/server': next }, { AUTH_MODE: 'users', PERSISTENCE_MODE: 'sheets' });
  assert.equal((await invalid.proxy(request())).status, 503);
});

test('SNS verification rejects untrusted topics and certificate hosts without network', async () => {
  let requests = 0;
  const topic = 'arn:aws:sns:us-east-1:123456789012:reachflow-events';
  const { verifySnsSignature } = load('src/lib/sns-validator.ts', {}, { AWS_SNS_TOPIC_ARNS: topic }, {
    fetch: async () => { requests++; throw new Error('Network forbidden'); },
  });
  assert.equal(await verifySnsSignature({ TopicArn: 'untrusted' }), false);
  assert.equal(await verifySnsSignature({ TopicArn: topic, Type: 'Notification', SigningCertURL: 'https://attacker.example/cert.pem' }), false);
  assert.equal(requests, 0);
});

test('SNS verifies signed payloads and rejects tampering with mocked certificate fetch', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const topic = 'arn:aws:sns:us-east-1:123456789012:reachflow-events';
  const message = { Type: 'Notification', Message: '{}', MessageId: 'test-id', Timestamp: new Date().toISOString(), TopicArn: topic,
    SigningCertURL: 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test.pem', SignatureVersion: '2' };
  const canonical = ['Message', 'MessageId', 'Timestamp', 'TopicArn', 'Type'].map(key => key + '\n' + message[key] + '\n').join('');
  message.Signature = crypto.sign('RSA-SHA256', Buffer.from(canonical), privateKey).toString('base64');
  const { verifySnsSignature } = load('src/lib/sns-validator.ts', {}, { AWS_SNS_TOPIC_ARNS: topic }, {
    fetch: async () => ({ ok: true, text: async () => publicKey.export({ type: 'spki', format: 'pem' }) }),
  });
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
  let submitted;
  const sdk = {
    SQSClient: class { async send(command) { submitted = command.input; } },
    SendMessageCommand: class { constructor(input) { this.input = input; } },
  };
  const { enqueueCampaignJob } = load('src/lib/sqs.ts', { '@aws-sdk/client-sqs': sdk }, { AWS_SQS_QUEUE_URL: 'https://sqs.example/queue' });
  const result = await enqueueCampaignJob({ campaignId: 'test', subject: 'test', htmlContent: '<p>test</p>', recipients: [], emailProvider: 'smtp',
    fromAddress: 'sender@example.com', smtpConfig: { pass: 'must-never-be-queued' } });
  assert.equal(result.success, true);
  assert.equal(submitted.MessageBody.includes('must-never-be-queued'), false);
  assert.equal(Object.hasOwn(JSON.parse(submitted.MessageBody), 'smtpConfig'), false);
});
