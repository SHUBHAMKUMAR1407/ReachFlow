import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

const port = await new Promise<number>((resolve) => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1', () => {
    const value = (socket.address() as import('node:net').AddressInfo).port;
    socket.close(() => resolve(value));
  });
});
const origin = `http://127.0.0.1:${port}`;
const password = randomBytes(32).toString('hex');
const env = {
  ...process.env,
  AUTH_MODE: 'operator',
  PERSISTENCE_MODE: 'sheets',
  APP_AUTH_USER: 'fictional-operator',
  APP_AUTH_PASSWORD: password,
  NODE_ENV: 'production' as const,
  SMTP_HOST: '',
  SMTP_USER: '',
  SMTP_PASS: '',
  IMAP_HOST: '',
  IMAP_PASS: '',
  GEMINI_API_KEY: '',
  AWS_ACCESS_KEY_ID: '',
  AWS_SECRET_ACCESS_KEY: '',
  AWS_SESSION_TOKEN: '',
  AWS_SQS_QUEUE_URL: '',
  AUTH_GOOGLE_ID: '',
  AUTH_GOOGLE_SECRET: '',
};
// Only render GET pages. Never invoke integration diagnostics, cron or sending routes.
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  { env, windowsHide: true, stdio: 'ignore' },
);
let checks = 0;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin)).ok) {
        ready = true;
        break;
      }
    } catch {
      /* Wait for the isolated listener. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'Operator smoke server did not start');
  const authorization = `Basic ${Buffer.from(`fictional-operator:${password}`).toString('base64')}`;
  for (const route of ['/app', '/app/campaigns/new', '/app/analytics', '/app/settings']) {
    assert.equal((await fetch(origin + route)).status, 401);
    checks++;
    const response = await fetch(origin + route, { headers: { authorization } });
    assert.equal(response.status, 200);
    checks++;
    const html = await response.text();
    assert.match(html, /Legacy Sheets mode is active/);
    if (route.endsWith('/new')) assert.match(html, /id="campaign"/);
    if (route === '/app/analytics') assert.match(html, /no statistics are invented/);
  }
  console.log(`${checks} isolated operator dashboard HTTP checks passed; no integration invoked.`);
} finally {
  const stopped = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await stopped;
}
