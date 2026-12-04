import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { simpleParser } from 'mailparser';
import assert from 'node:assert/strict';

// Only the disposable parent harness may run this integration test.
const database = new URL(process.env.REACHFLOW_TEST_DATABASE_URL || '');
if (database.hostname !== '127.0.0.1' || !/^\/reachflow_test_[a-f0-9]{24}$/.test(database.pathname) || process.env.DATABASE_URL !== database.toString()) throw new Error('Run through the isolated database harness');
const port = await new Promise(resolvePort => {
  const server = createServer(); server.listen(0, '127.0.0.1', () => { const selected = server.address().port; server.close(() => resolvePort(selected)); });
});
const origin = `http://127.0.0.1:${port}`;
const captured = [];
const sockets = new Set();
// Deliberately local SMTP test transport; no relaying, DNS or external delivery.
const smtp = createServer(socket => {
  sockets.add(socket); socket.on('close', () => sockets.delete(socket));
  socket.write('220 localhost Fictional test capture\r\n');
  let buffer = '', data = false, message = [];
  socket.on('data', chunk => {
    buffer += chunk.toString();
    if (buffer.length > 2000000) { socket.destroy(); return; }
    let index;
    while ((index = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 2);
      if (data) {
        if (line === '.') {
          data = false;
          const raw = message.join('\r\n'); message = [];
          simpleParser(raw).then(parsed => { captured.push(parsed); socket.write('250 Captured locally\r\n'); }).catch(() => socket.write('550 Parse failed\r\n'));
        } else message.push(line.startsWith('..') ? line.slice(1) : line);
      } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) socket.write('235 Authentication successful\r\n');
      else if (/^DATA/i.test(line)) { data = true; socket.write('354 End with dot\r\n'); }
      else if (/^QUIT/i.test(line)) socket.end('221 Bye\r\n');
      else socket.write('250 OK\r\n');
    }
  });
});
await new Promise(resolveListen => smtp.listen(0, '127.0.0.1', resolveListen));
const env = { ...process.env, AUTH_MODE: 'users', PERSISTENCE_MODE: 'postgres', AUTH_URL: origin,
  AUTH_SECRET: randomBytes(32).toString('hex'), AUTH_EMAIL_TRANSPORT: 'smtp', AUTH_GOOGLE_ID: '', AUTH_GOOGLE_SECRET: '',
  AUTH_SMTP_HOST: '127.0.0.1', AUTH_SMTP_PORT: String(smtp.address().port), AUTH_SMTP_USER: 'fictional', AUTH_SMTP_PASS: randomBytes(16).toString('hex'), AUTH_EMAIL_FROM: 'security@example.invalid',
  NODE_ENV: 'production', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', IMAP_HOST: '', IMAP_PASS: '',
  AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '', AWS_SESSION_TOKEN: '', AWS_SQS_QUEUE_URL: '', AWS_SNS_TOPIC_ARNS: '', GEMINI_API_KEY: '',
  NEXT_PUBLIC_BASE_URL: origin, TRACKING_SIGNING_SECRET: randomBytes(32).toString('hex'),
};
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.resume(); server.stderr.resume();
let checks = 0;
async function call(path, status, body, cookie, headers = {}) {
  const response = await fetch(origin + path, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal(response.status, status, `${path.split('?')[0]} unexpected status`);
  checks++;
  return response;
}
async function mail(email, subject) {
  const found = captured.find(message => message.subject === subject && message.to?.value.some(address => address.address === email));
  assert.ok(found, 'Expected fictional captured auth email');
  const link = /href="([^"]+)"/.exec(found.html || '')?.[1];
  assert.ok(link, 'Expected authentication link');
  return new URL(link.replaceAll('&amp;', '&')).searchParams.get('token');
}
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    try { if ((await fetch(origin + '/login')).status === 200) { ready = true; break; } } catch { /* Startup. */ }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 500));
  }
  assert.ok(ready, 'Compiled app did not start');
  for (const page of ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email']) {
    const response = await call(page, 200);
    assert.match(await response.text(), /ReachFlow/);
  }
  await call('/login', 200, undefined, undefined, { 'user-agent': 'Fictional mobile smoke; viewport 390' });
  await call('/', 307); await call('/onboarding', 307);
  await call('/api/workspaces', 401); await call('/api/send', 401, {});
  await call('/api/account', 401, undefined, undefined, { authorization: `Basic ${Buffer.from('operator:fictional').toString('base64')}` });
  const email = `http-${randomUUID()}@example.invalid`, password = 'fictional-http-passphrase-52!';
  const registration = { name: 'Fictional HTTP User', email, password };
  const initial = await call('/api/auth/sign-up/email', 200, registration);
  const duplicate = await call('/api/auth/sign-up/email', 200, registration);
  assert.deepEqual(await initial.json(), await duplicate.json(), 'registration must not enumerate accounts');
  await call('/api/auth/sign-in/email', 403, { email, password });
  const token = await mail(email, 'Verify your ReachFlow email');
  const confirmPage = await call(`/verify-email?token=${encodeURIComponent(token)}`, 200);
  assert.match(await confirmPage.text(), /Verify email/);
  await call(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, 200);
  const login = await call('/api/auth/sign-in/email', 200, { email, password });
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.match(login.headers.get('set-cookie') || '', /httponly/i);
  await call('/onboarding', 200, undefined, cookie); await call('/', 200, undefined, cookie);
  const workspaceData = await (await call('/api/workspaces', 200, undefined, cookie)).json();
  assert.equal(workspaceData.memberships.length, 1); assert.equal(workspaceData.memberships[0].role, 'OWNER');
  await call('/api/fetch-recipients', 403, undefined, cookie);
  await call('/api/sheets/meta', 403, undefined, cookie);
  const metadata = await (await call('/api/smtp-config', 200, undefined, cookie)).json();
  assert.deepEqual(metadata, { configured: false, persistenceMode: 'postgres', provider: 'smtp' });
  await call('/api/workspaces', 403, { action: 'create', name: 'Invalid CSRF' }, cookie, { origin: 'https://attacker.invalid' });
  await call('/api/workspaces', 403, { action: 'switch', workspaceId: randomUUID() }, cookie);
  const created = await (await call('/api/workspaces', 200, { action: 'create', name: 'HTTP additional workspace' }, cookie)).json();
  await call('/api/workspaces', 200, { action: 'switch', workspaceId: created.id }, cookie);
  await call('/api/workspaces', 200, { action: 'rename', name: 'Renamed workspace' }, cookie);
  await call('/api/account', 200, { action: 'profile', name: 'Updated Fictional User', image: '' }, cookie);
  await call('/api/account', 403, { action: 'revoke', sessionId: randomUUID(), password: 'incorrect' }, cookie);
  await call('/api/auth/request-password-reset', 200, { email });
  await call('/api/auth/request-password-reset', 200, { email: `absent-${randomUUID()}@example.invalid` });
  const reset = await mail(email, 'Reset your ReachFlow password');
  const nextPassword = 'fictional-http-replacement-passphrase!';
  await call('/api/auth/reset-password', 200, { token: reset, newPassword: nextPassword });
  await call('/api/account', 401, undefined, cookie);
  await call('/api/auth/reset-password', 400, { token: reset, newPassword: nextPassword });
  const login2 = await call('/api/auth/sign-in/email', 200, { email, password: nextPassword });
  const cookie2 = login2.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const otherLogin = await call('/api/auth/sign-in/email', 200, { email, password: nextPassword });
  const otherCookie = otherLogin.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const account = await (await call('/api/account', 200, undefined, cookie2)).json();
  assert.ok(account.sessions.every(session => !Object.hasOwn(session, 'token')), 'settings must not expose raw session tokens');
  const otherSession = account.sessions.find(session => !session.current);
  assert.ok(otherSession, 'Expected a second fictional session');
  await call('/api/account', 200, { action: 'revoke', sessionId: otherSession.id, password: nextPassword }, cookie2);
  await call('/api/account', 401, undefined, otherCookie);
  await call('/api/account', 200, undefined, cookie2);
  await call('/api/auth/sign-out', 200, {}, cookie2); await call('/api/account', 401, undefined, cookie2);
  const rateEmail = `rate-${randomUUID()}@example.invalid`;
  for (let attempt = 0; attempt < 8; attempt++) await call('/api/auth/sign-in/email', 401, { email: rateEmail, password });
  await call('/api/auth/sign-in/email', 429, { email: rateEmail, password });
  console.log(`${checks} authentication HTTP/rendering checks passed with fictional data and offline capture.`);
} finally {
  const stopped = new Promise(resolveExit => server.once('exit', resolveExit)); server.kill(); await stopped;
  for (const socket of sockets) socket.destroy();
  await new Promise(resolveClose => smtp.close(resolveClose));
  console.log('Stopped isolated authentication HTTP server.');
}
