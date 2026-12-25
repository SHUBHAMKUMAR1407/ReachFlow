import { spawn } from 'node:child_process';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { simpleParser } from 'mailparser';
import assert from 'node:assert/strict';

// Only the disposable parent harness may run this integration test.
const database = new URL(process.env.REACHFLOW_TEST_DATABASE_URL || '');
if (
  database.hostname !== '127.0.0.1' ||
  !/^\/reachflow_test_[a-f0-9]{24}$/.test(database.pathname) ||
  process.env.DATABASE_URL !== database.toString()
)
  throw new Error('Run through the isolated database harness');
const port = await new Promise<number>((resolvePort) => {
  const server = createServer();
  server.listen(0, '127.0.0.1', () => {
    const selected = (server.address() as AddressInfo).port;
    server.close(() => resolvePort(selected));
  });
});
const origin = `http://127.0.0.1:${port}`;
const captured: import('mailparser').ParsedMail[] = [];
const sockets = new Set<Socket>();
// Deliberately local SMTP test transport; no relaying, DNS or external delivery.
const smtp = createServer((socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.write('220 localhost Fictional test capture\r\n');
  let buffer = '',
    data = false,
    message: string[] = [];
  socket.on('data', (chunk) => {
    buffer += chunk.toString();
    if (buffer.length > 2000000) {
      socket.destroy();
      return;
    }
    let index;
    while ((index = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (data) {
        if (line === '.') {
          data = false;
          const raw = message.join('\r\n');
          message = [];
          simpleParser(raw)
            .then((parsed) => {
              captured.push(parsed);
              socket.write('250 Captured locally\r\n');
            })
            .catch(() => socket.write('550 Parse failed\r\n'));
        } else message.push(line.startsWith('..') ? line.slice(1) : line);
      } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH PLAIN/i.test(line)) socket.write('235 Authentication successful\r\n');
      else if (/^DATA/i.test(line)) {
        data = true;
        socket.write('354 End with dot\r\n');
      } else if (/^QUIT/i.test(line)) socket.end('221 Bye\r\n');
      else socket.write('250 OK\r\n');
    }
  });
});
await new Promise<void>((resolveListen) => smtp.listen(0, '127.0.0.1', resolveListen));
const env = {
  ...process.env,
  READINESS_TOKEN: randomBytes(32).toString('hex'),
  AUTH_MODE: 'users',
  PERSISTENCE_MODE: 'postgres',
  AUTH_URL: origin,
  AUTH_SECRET: randomBytes(32).toString('hex'),
  AUTH_EMAIL_TRANSPORT: 'smtp',
  EMAIL_CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  AUTH_GOOGLE_ID: 'fictional.apps.googleusercontent.com',
  AUTH_GOOGLE_SECRET: randomBytes(32).toString('hex'),
  AUTH_SMTP_HOST: '127.0.0.1',
  AUTH_SMTP_PORT: String((smtp.address() as AddressInfo).port),
  AUTH_SMTP_USER: 'fictional',
  AUTH_SMTP_PASS: randomBytes(16).toString('hex'),
  AUTH_EMAIL_FROM: 'security@example.invalid',
  NODE_ENV: 'production' as const,
  TENANT_EMAIL_HOST_ALLOWLIST: 'smtp.gmail.com',
  SMTP_HOST: '',
  SMTP_USER: '',
  SMTP_PASS: '',
  IMAP_HOST: '',
  IMAP_PASS: '',
  AWS_ACCESS_KEY_ID: '',
  AWS_SECRET_ACCESS_KEY: '',
  AWS_SESSION_TOKEN: '',
  AWS_SQS_QUEUE_URL: '',
  AWS_SNS_TOPIC_ARNS: '',
  GEMINI_API_KEY: '',
  NEXT_PUBLIC_BASE_URL: origin,
  TRACKING_SIGNING_SECRET: randomBytes(32).toString('hex'),
};
const server = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
  { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stdout.resume();
server.stderr.resume();
let checks = 0;
async function call(
  path: string,
  status: number,
  body?: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'manual',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.equal(response.status, status, `${path.split('?')[0]} unexpected status`);
  checks++;
  return response;
}
async function mail(email: string, subject: string) {
  const found = captured.find(
    (message) =>
      message.subject === subject &&
      [message.to].flat().some((to) => to?.value.some((address) => address.address === email)),
  );
  assert.ok(found, 'Expected fictional captured auth email');
  const link = /href="([^"]+)"/.exec(found.html || '')?.[1];
  assert.ok(link, 'Expected authentication link');
  const token = new URL(link.replaceAll('&amp;', '&')).searchParams.get('token');
  assert.ok(token, 'Expected token in authentication link');
  return token;
}
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      if ((await fetch(origin + '/login')).status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* Startup. */
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  assert.ok(ready, 'Compiled app did not start');
  for (const page of ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email']) {
    const response = await call(page, 200);
    const html = await response.text();
    assert.match(html, /ReachFlow/);
    assert.match(html, /rf-auth-shell/);
    assert.match(html, /rf-auth-brand/);
    assert.equal(html.includes('Continue with Google'),page==='/login'||page==='/register',page);
    if (page === '/login') {
      assert.match(html, /name="rememberMe"/);
      assert.match(html, /Forgot password\?/);
    }
  }
  await call('/login', 200, undefined, undefined, { 'user-agent': 'Fictional mobile smoke; viewport 390' });
  const landing = await call('/', 200);
  const landingHtml = await landing.text();
  assert.match(landingHtml, /Better Emails\./);
  assert.match(landingHtml, /Illustrative product concept/);
  assert.match(landingHtml, /fictional data/);
  assert.doesNotMatch(landingHtml, /id="campaign"/, 'public landing must not contain the protected wizard');
  for (const match of landingHtml.matchAll(/href="#([^"]+)"/g))
    assert.ok(landingHtml.includes('id="' + match[1] + '"'), 'Section navigation target missing');
  for (const width of [360, 390, 768, 1024, 1440, 1920])
    await call('/', 200, undefined, undefined, {
      'user-agent': 'Fictional rendering smoke',
      'viewport-width': String(width),
    });
  await call('/app', 307);
  await call('/onboarding', 307);
  for (const route of ['/app/campaigns/new', '/app/contacts', '/app/analytics', '/app/settings'])
    await call(route, 307);
  await call('/api/dashboard/contacts', 401, [{ email: 'unauthorised@example.invalid' }]);
  await call('/', 307, {});
  await call('/reachflow.svg', 200);
  await call('/apple-touch-icon.png', 200);
  await call('/api/workspaces', 401);
  await call('/api/send', 401, {});
  await call('/api/account', 401, undefined, undefined, {
    authorization: `Basic ${Buffer.from('operator:fictional').toString('base64')}`,
  });
  const email = `http-${randomUUID()}@example.invalid`,
    password = 'fictional-http-passphrase-52!';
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
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  assert.match(login.headers.get('set-cookie') || '', /httponly/i);
  await call('/onboarding', 200, undefined, cookie);
  await call('/', 200, undefined, cookie);
  await call('/app', 200, undefined, cookie);
  await call('/api/health/live', 204);
  await call('/api/health/ready', 401);
  await call('/api/health/ready', 401, undefined, undefined, { authorization: 'Bearer invalid' });
  await call('/api/health/ready', 204, undefined, undefined, {
    authorization: 'Bearer ' + env.READINESS_TOKEN,
  });
  const pricingHtml = await (await call('/pricing', 200)).text();
  for (const label of ['Free', 'Starter', 'Professional', 'Business', 'Enterprise', 'Compare plans'])
    assert.ok(pricingHtml.includes(label));
  await call('/api/billing/webhook', 400, { livemode: false });
  await call('/api/billing', 401, { action: 'select' });
  const securityProbe = await call('/app', 200, undefined, cookie);
  assert.equal(securityProbe.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(securityProbe.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(securityProbe.headers.get('x-frame-options'), 'DENY');
  assert.equal(securityProbe.headers.get('x-powered-by'), null);
  assert.match(securityProbe.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.match(securityProbe.headers.get('permissions-policy') || '', /camera=\(\)/);
  assert.match(securityProbe.headers.get('cache-control') || '', /no-store/);
  await securityProbe.arrayBuffer();
  await call('/api/auth/sign-in/email', 413, { email: 'large@example.invalid', password: 'x'.repeat(17000) });
  await call('/api/workspaces', 413, { action: 'rename', name: 'x'.repeat(70020) }, cookie);
  await call('/api/account', 413, { action: 'rename', name: 'x'.repeat(8200) }, cookie);
  await call('/api/billing', 413, { action: 'refresh', value: 'x'.repeat(8300) }, cookie);
  await call('/api/dashboard/contacts', 413, { csv: 'x'.repeat(262150) }, cookie);
  if (process.env.REACHFLOW_BENCHMARK === 'true')
    await (await import('./phase16-benchmark.mts')).benchmark(origin, cookie);
  const workspaceData = await (await call('/api/workspaces', 200, undefined, cookie)).json();
  assert.equal(workspaceData.memberships.length, 1);
  assert.equal(workspaceData.memberships[0].role, 'OWNER');
  const overview = await (await call('/app?days=7', 200, undefined, cookie)).text();
  assert.match(overview, /Welcome back/);
  assert.match(overview, /Verified deliveries/);
  assert.doesNotMatch(overview, /id="campaign"/, 'overview must not embed the wizard');
  for (const route of [
    '/app/campaigns',
    '/app/contacts',
    '/app/templates',
    '/app/inbox',
    '/app/automation',
    '/app/analytics?days=90',
    '/app/integrations',
    '/app/suppression',
    '/app/settings',
  ]) {
    const html = await (await call(route, 200, undefined, cookie)).text();
    assert.match(html, /rf-dash-sidebar/);
  }
  const sendingPath = '/api/manage/accounts';
  const senderPage = await (await call('/app/settings/sending', 200, undefined, cookie)).text();
  assert.match(senderPage, /Sending accounts/);
  assert.match(senderPage, /Add account/);
  assert.ok(!senderPage.includes(env.AUTH_GOOGLE_SECRET));
  await call('/api/gmail/connect',401,{replies:true});
  await call('/api/gmail/connect',403,{replies:true},cookie,{origin:'https://other.invalid'});
  const googleResponse = await call('/api/gmail/connect',200,{replies:true},cookie);
  const googleUrl = new URL((await googleResponse.json()).url);
  assert.equal(googleUrl.origin,'https://accounts.google.com');
  assert.equal(googleUrl.searchParams.get('redirect_uri'),origin+'/api/gmail/callback');
  assert.equal(googleUrl.searchParams.get('code_challenge_method'),'S256');
  assert.match(googleUrl.searchParams.get('scope') || '',/gmail.metadata/);
  const pkce = googleResponse.headers.get('set-cookie')!;
  assert.match(pkce,/HttpOnly/i);
  const browser = cookie+'; '+pkce.split(';')[0];
  const denied = '/api/gmail/callback?error=access_denied&state='+googleUrl.searchParams.get('state');
  const callback = await call(denied,303,undefined,browser,{'sec-fetch-site':'cross-site',origin:'https://accounts.google.com'});
  assert.equal(callback.headers.get('location'),origin+'/app/settings/sending?gmail=cancelled');
  assert.match((await call(denied,303,undefined,browser)).headers.get('location') || '',/gmail=expired/);
  await call('/api/auth/sign-in/social',400,{provider:'google',scopes:['gmail.send']});
  const signin = await call('/api/auth/sign-in/social',200,{provider:'google',callbackURL:'/onboarding'});
  const loginURL = new URL((await signin.json()).url);
  assert.equal(loginURL.searchParams.get('redirect_uri'),origin+'/api/auth/callback/google');
  assert.doesNotMatch(loginURL.searchParams.get('scope')||'',/gmail/);
  assert.match(senderPage, /personal Gmail/i);
  // User mode must never accept an alternate SMTP endpoint for a personal Gmail login.
  await call(sendingPath, 400, {
    action: 'create',
    provider: 'SMTP',
    name: 'Offline Gmail',
    fromEmail: 'test' + randomUUID().replaceAll('-', '').slice(0, 8) + '@gmail.com',
    host: 'relay.example.invalid',
    port: 465,
    pass: 'fixture-only',
  }, cookie);
  const domainRequest = { action: 'addDomain', domain: 'local.example.invalid', selector: 'offline' };
  await call(sendingPath, 403, domainRequest, cookie, { origin: 'https://attacker.invalid' });
  await call(
    sendingPath,
    400,
    { action: 'addDomain', domain: 'https://bad.invalid', selector: 'wrong' },
    cookie,
  );
  const domainEntry = await (await call(sendingPath, 200, domainRequest, cookie)).json();
  const sendingView = await call(sendingPath, 200, undefined, cookie);
  assert.match(sendingView.headers.get('cache-control') || '', /no-store/);
  const list = await sendingView.json();
  assert.equal(list.gmailEnabled, true);
  assert.ok(
    list.domains.some(
      (d: { id: string; name: string }) => d.id === domainEntry.id && d.name === 'local.example.invalid',
    ),
  );
  assert.doesNotMatch(JSON.stringify(list), /encryptedCredentials|smtpPassword|secretAccessKey|refreshToken/);
  await call(sendingPath, 400, { action: 'removeDomain', id: domainEntry.id, revision: 1 }, cookie);
  await call(
    sendingPath,
    200,
    { action: 'removeDomain', id: domainEntry.id, revision: 1, confirm: true },
    cookie,
  );
  await call(sendingPath, 400, { action: 'policy', limit: 0, paused: false, confirm: true }, cookie);
  await call('/app/campaigns/setup', 200, undefined, cookie);
  const analyticsPage = await (
    await call('/app/analytics?days=7&interval=week', 200, undefined, cookie)
  ).text();
  assert.match(analyticsPage, /Performance over time/);
  assert.match(analyticsPage, /Export CSV/);
  assert.match(analyticsPage, /Campaign performance/);
  assert.match(analyticsPage, /UTC/);
  const analyticsCsv = await call('/api/manage/analytics?view=delivery&days=7', 200, undefined, cookie);
  assert.match(analyticsCsv.headers.get('content-type') || '', /text\/csv/);
  assert.match(analyticsCsv.headers.get('cache-control') || '', /no-store/);
  assert.match(await analyticsCsv.text(), /email/);
  await call('/api/manage/analytics?interval=year', 400, undefined, cookie);
  await call('/api/manage/analytics?start=2026-02-30&end=2026-03-03', 400, undefined, cookie);
  await call('/api/manage/analytics?workspaceId=other', 400, undefined, cookie);
  const wizard = await (await call('/app/campaigns/new', 200, undefined, cookie)).text();
  assert.match(wizard, /id="campaign"/);
  assert.match(wizard, /Campaign details/);
  const flows = '/api/manage/automation';
  const automation = await (await call('/app/automation', 200, undefined, cookie)).text();
  assert.match(automation, /New workflow/);
  assert.match(automation, /Campaign follow-ups/);
  assert.match(
    await (await call('/app/automation?view=rules', 200, undefined, cookie)).text(),
    /Back to workflows/,
  );
  assert.match(
    await (await call('/app/automation?flow=new', 200, undefined, cookie)).text(),
    /Workflow settings/,
  );
  const draftFlow = {
    workflow: true,
    action: 'save',
    name: 'Offline flow',
    emailAccountId: '',
    contactIds: [],
    dailyLimit: 50,
    timeZone: 'Asia/Kolkata',
    start: '',
    steps: [{ kind: 'delay', minutes: 15 }],
  };
  await call(flows, 403, draftFlow, cookie, { origin: 'https://attacker.invalid' });
  const offlineFlow = await (await call(flows, 200, draftFlow, cookie)).json();
  assert.equal(offlineFlow.status, 'DRAFT');
  assert.match(
    await (await call('/app/automation?flow=' + offlineFlow.id, 200, undefined, cookie)).text(),
    /Offline flow/,
  );
  await call(flows, 400, { ...draftFlow, ...offlineFlow, timeZone: 'Wrong/City' }, cookie);
  await call(flows, 400, { ...draftFlow, ...offlineFlow, action: 'activate' }, cookie);
  await call(flows, 400, { ...draftFlow, ...offlineFlow, revision: 2 }, cookie);
  await call(flows, 200, { ...draftFlow, ...offlineFlow, name: 'Offline update' }, cookie);
  const workflowReport = await (
    await call('/app/analytics?view=automation&id=' + offlineFlow.id, 200, undefined, cookie)
  ).text();
  assert.match(workflowReport, /Step performance/);
  assert.match(workflowReport, /Offline update/);
  await call('/api/manage/analytics?view=automation&id=' + offlineFlow.id, 200, undefined, cookie);
  const gallery = await (await call('/app/templates?source=starters', 200, undefined, cookie)).text();
  for (const title of [
    'Email templates',
    'New template',
    'Import HTML',
    'Filter by category',
    'All templates',
    'Template gallery',
    'Preview',
    'Welcome',
    'Newsletter',
    'Transactional',
  ]) {
    assert.ok(gallery.includes(title), 'Missing library entry ' + title);
  }
  assert.match(gallery, /sandbox=""/);
  const welcome = await (
    await call('/api/manage/templates?library=true&category=Welcome', 200, undefined, cookie)
  ).json();
  const billingHtml = await (await call('/app/billing', 200, undefined, cookie)).text();
  assert.match(billingHtml, /Usage and allowances/);
  assert.match(billingHtml, /Invoices and payments/);
  assert.doesNotMatch(billingHtml, /sk_test_|whsec_|STRIPE_SECRET_KEY|BILLING_ADMIN_USER_ID/);
  const billingInput = {
    action: 'select',
    requestId: randomUUID(),
    workspaceId: workspaceData.activeWorkspaceId,
    version: '',
    plan: 'STARTER',
    cycle: 'monthly',
    password,
  };
  await call('/api/billing', 403, { ...billingInput, workspaceId: randomUUID() }, cookie);
  await call('/api/billing', 403, { ...billingInput, action: 'suspend' }, cookie);
  await call('/api/billing', 409, billingInput, cookie);
  const original = welcome.rows.find(
    (row: { starter: boolean; editorBlocks: unknown[] }) => row.starter && row.editorBlocks.length > 2,
  );
  assert.ok(original);
  await call('/api/manage/templates', 403, { action: 'duplicate', id: original.id }, cookie, {
    origin: 'https://attacker.invalid',
  });
  const copy = await (
    await call(
      '/api/manage/templates',
      200,
      { action: 'duplicate', id: original.id, name: 'Offline welcome' },
      cookie,
    )
  ).json();
  const role = await (
    await call('/api/manage/templates?library=true&key=' + copy.id, 200, undefined, cookie)
  ).json();
  assert.equal(role.name, 'Offline welcome');
  assert.deepEqual(role.editorBlocks, original.editorBlocks);
  await call('/api/manage/templates', 200, { action: 'star', id: copy.id, favourite: true }, cookie);
  const starred = await (
    await call('/api/manage/templates?library=true&source=starred', 200, undefined, cookie)
  ).json();
  assert.equal(starred.rows[0].id, copy.id);
  assert.equal(starred.total, 1);
  const fromLibrary = await (
    await call('/app/campaigns/new?template=' + copy.id, 200, undefined, cookie)
  ).text();
  assert.match(fromLibrary, /Offline welcome/);
  await call(
    '/api/manage/templates',
    200,
    { action: 'rename', id: copy.id, revision: 1, name: 'Renamed welcome' },
    cookie,
  );
  await call(
    '/api/manage/templates',
    400,
    { action: 'rename', id: copy.id, revision: 1, name: 'Stale' },
    cookie,
  );
  const imported = await (
    await call(
      '/api/manage/templates',
      200,
      {
        action: 'import',
        subject: 'Test',
        name: 'Imported',
        category: 'Promotional',
        htmlBody: '<p onclick="x()">Hello {{firstName}}</p><script>bad()</script>',
      },
      cookie,
    )
  ).json();
  const definition = await (
    await call('/api/manage/templates?library=true&key=' + imported.id, 200, undefined, cookie)
  ).json();
  assert.match(definition.htmlBody, /Unsubscribe/);
  assert.doesNotMatch(definition.htmlBody, /onclick|<script/);
  await call(
    '/api/manage/templates',
    200,
    { action: 'delete', id: copy.id, revision: 2, confirm: true },
    cookie,
  );
  await call('/api/manage/templates?library=true&key=' + copy.id, 400, undefined, cookie);
  await call(
    '/api/manage/templates',
    200,
    { action: 'restore', id: copy.id, revision: 3, confirm: true },
    cookie,
  );
  await call('/api/manage/templates?library=true&sort=bad', 400, undefined, cookie);
  await call('/api/manage/contacts?page=0', 400, undefined, cookie);
  await call('/api/manage/contacts', 403, { action: 'save', email: 'rejected@example.invalid' }, cookie, {
    origin: 'https://attacker.invalid',
  });
  const profile = await (
    await call(
      '/api/manage/contacts',
      200,
      { action: 'save', email: 'profile@example.invalid', attributes: { region: 'Local' } },
      cookie,
    )
  ).json();
  const segment = await (
    await call('/api/manage/lists', 200, { action: 'create', name: 'Review group' }, cookie)
  ).json();
  await call('/api/manage/lists', 200, { action: 'add', id: segment.id, contactIds: [profile.id] }, cookie);
  const filtered = await (
    await call('/api/manage/contacts?list=' + segment.id, 200, undefined, cookie)
  ).json();
  assert.equal(filtered.rows[0].lists[0].name, 'Review group');
  const input = {
    name: 'Offline review',
    subject: 'Hello {{region}}',
    htmlContent: '<p>Sample</p>',
    contactIds: [profile.id],
  };
  const sample = await (
    await call('/api/manage/campaigns', 200, { ...input, action: 'test' }, cookie)
  ).json();
  assert.equal(sample.previews[0].subject, 'Hello Local');
  const draft = await (await call('/api/manage/campaigns', 200, { ...input, action: 'save' }, cookie)).json();
  assert.match(
    await (await call('/app/campaigns/' + draft.id + '/edit', 200, undefined, cookie)).text(),
    /Offline review/,
  );
  if (process.env.REACHFLOW_TEST_BROWSER_UI === 'true') {
    await (await import('./phase16-browser.mts')).browserChecks(origin, email, password, draft.id);
  }
  const designer = await (
    await call('/app/campaigns/' + draft.id + '/edit?design=true', 200, undefined, cookie)
  ).text();
  for (const label of [
    'Content blocks',
    'Preheader',
    'Email canvas',
    'Desktop preview',
    'Mobile preview',
    'Insert Image',
    'Undo',
    'Save',
  ])
    assert.ok(designer.includes(label), 'Missing editor control ' + label);
  assert.match(designer, /Offline review/);
  await call(
    '/api/manage/campaigns',
    400,
    { ...input, action: 'save', editorBlocks: [{ type: 'layout', version: 1 }] },
    cookie,
  );
  await call('/api/manage/campaigns', 400, { ...draft, action: 'archive', confirm: false }, cookie);
  assert.match(
    await (await call('/api/manage/contacts?q=profile&export=csv', 200, undefined, cookie)).text(),
    /profile@example.invalid/,
  );
  // With loading.tsx, Next.js can commit a 200 streaming shell before notFound().
  // Assert the final access-safe not-found UI, rather than requiring an unstreamed 404.
  const missing = await fetch(origin + `/app/campaigns/${randomUUID()}`, {
    headers: { cookie },
    redirect: 'manual',
  });
  assert.ok([200, 404].includes(missing.status));
  checks++;
  assert.match(await missing.text(), /Campaign not found/);
  await call('/api/dashboard/contacts', 403, [{ email: 'blocked@example.invalid' }], cookie, {
    origin: 'https://attacker.invalid',
  });
  await call(
    '/api/dashboard/contacts',
    200,
    [{ email: 'dashboard@example.invalid', firstName: 'Fictional' }],
    cookie,
  );
  assert.match(
    await (await call('/app/contacts', 200, undefined, cookie)).text(),
    /dashboard@example.invalid/,
  );
  await call('/api/fetch-recipients', 403, undefined, cookie);
  await call('/api/sheets/meta', 403, undefined, cookie);
  const metadata = await (await call('/api/smtp-config', 200, undefined, cookie)).json();
  assert.deepEqual(metadata, { configured: false, persistenceMode: 'postgres', provider: 'smtp' });
  await call('/api/workspaces', 403, { action: 'create', name: 'Invalid CSRF' }, cookie, {
    origin: 'https://attacker.invalid',
  });
  await call('/api/workspaces', 403, { action: 'switch', workspaceId: randomUUID() }, cookie);
  const created = await (
    await call('/api/workspaces', 200, { action: 'create', name: 'HTTP additional workspace' }, cookie)
  ).json();
  await call('/api/workspaces', 200, { action: 'switch', workspaceId: created.id }, cookie);
  await call('/api/manage/activity?id=' + profile.id, 400, undefined, cookie);
  await call('/api/manage/templates?library=true&key=' + copy.id, 400, undefined, cookie);
  await call('/api/manage/templates', 400, { action: 'duplicate', id: copy.id }, cookie);
  assert.equal(
    (await (await call('/api/manage/templates?library=true&source=mine', 200, undefined, cookie)).json())
      .total,
    0,
  );
  await call('/api/manage/campaigns', 400, { ...input, action: 'test' }, cookie);
  assert.doesNotMatch(
    await (await call('/app/contacts', 200, undefined, cookie)).text(),
    /dashboard@example.invalid/,
    'switching must isolate imported contacts',
  );
  await call('/api/workspaces', 200, { action: 'rename', name: 'Renamed workspace' }, cookie);
  await call('/api/account', 200, { action: 'profile', name: 'Updated Fictional User', image: '' }, cookie);
  await call(
    '/api/account',
    403,
    { action: 'revoke', sessionId: randomUUID(), password: 'incorrect' },
    cookie,
  );
  await call('/api/auth/request-password-reset', 200, { email });
  await call('/api/auth/request-password-reset', 200, { email: `absent-${randomUUID()}@example.invalid` });
  const reset = await mail(email, 'Reset your ReachFlow password');
  // Isolated, verified synthetic account. Exercise role changes with its original session cookie.
  const teamPage = await (await call('/app/team', 200, undefined, cookie)).text();
  assert.match(teamPage, /Invite member/);
  const team = await (await call('/api/workspaces', 200, undefined, cookie)).json();
  assert.equal(team.activeWorkspaceId, created.id);
  assert.equal(team.members.length, 1);
  assert.doesNotMatch(JSON.stringify(team), /tokenHash|passwordHash|encryptedCredentials/);
  await call(
    '/api/workspaces',
    403,
    { action: 'delete', workspaceId: created.id, confirmation: 'Renamed workspace', password: 'wrong' },
    cookie,
  );
  await call(
    '/api/workspaces',
    403,
    { action: 'invite', role: 'OWNER', email: 'blocked@example.invalid', password },
    cookie,
  );
  await call(
    '/api/workspaces',
    200,
    { action: 'branding', brand: 'Offline team', color: '#336699', timezone: 'Asia/Kolkata' },
    cookie,
  );
  const invite = await (
    await call(
      '/api/workspaces',
      200,
      { action: 'invite', email: 'phase14-' + randomUUID() + '@example.invalid', role: 'EDITOR', password },
      cookie,
    )
  ).json();
  await call(
    '/api/workspaces',
    200,
    { action: 'revoke', workspaceId: created.id, id: invite.id, password },
    cookie,
  );
  const { Client } = await import('pg');
  const fixtureDb = new Client({ connectionString: database.toString() });
  await fixtureDb.connect();
  try {
    const replaceRole = async (role: string) => {
      const result = await fixtureDb.query(
        'UPDATE "WorkspaceMember" SET "role"=$1 WHERE "id"=$2 AND "workspaceId"=$3',
        [role, team.members[0].id, created.id],
      );
      assert.equal(result.rowCount, 1);
    };
    await replaceRole('VIEWER');
    await call('/api/billing', 403, { ...billingInput, workspaceId: created.id }, cookie);
    const restricted = await (await call('/api/workspaces', 200, undefined, cookie)).json();
    assert.equal(restricted.members.length + restricted.logs.length + restricted.invitations.length, 0);
    await call('/api/workspaces', 403, { action: 'rename', name: 'Denied' }, cookie);
    await call('/api/manage/campaigns', 200, undefined, cookie);
    await call('/api/manage/contacts', 403, undefined, cookie);
    await call('/api/manage/accounts', 403, undefined, cookie);
    await call('/api/manage/composer', 403, undefined, cookie);
    await call('/api/manage/templates', 403, { action: 'create' }, cookie);
    await replaceRole('EDITOR');
    await call('/api/manage/composer', 200, undefined, cookie);
    await call('/api/manage/contacts', 403, undefined, cookie);
    const contentOnly = {
      action: 'save',
      name: 'Editor content',
      subject: 'Review only',
      htmlContent: '<p>Offline draft</p>',
    };
    const saved = await (await call('/api/manage/campaigns', 200, contentOnly, cookie)).json();
    assert.ok(saved.id);
    await call('/api/manage/campaigns', 403, { ...contentOnly, contactIds: [profile.id] }, cookie);
    await call('/api/manage/campaigns', 403, { ...contentOnly, action: 'test' }, cookie);
    await call(
      '/api/manage/templates',
      200,
      { action: 'duplicate', id: original.id, name: 'Edited starter' },
      cookie,
    );
    await replaceRole('ANALYST');
    await call('/api/manage/analytics', 200, undefined, cookie);
    await call('/api/manage/analytics?view=delivery', 403, undefined, cookie);
    await replaceRole('MANAGER');
    await call('/api/manage/contacts', 200, undefined, cookie);
    await call('/api/manage/accounts', 403, undefined, cookie);
    await call('/api/manage/analytics', 403, undefined, cookie);
    await replaceRole('ADMIN');
    await call('/api/manage/accounts', 200, undefined, cookie);
    await call(
      '/api/workspaces',
      403,
      { action: 'invite', role: 'ADMIN', email: 'blocked@example.invalid', password },
      cookie,
    );
    await replaceRole('OWNER');
  } finally {
    await fixtureDb.end();
  }
  const nextPassword = 'fictional-http-replacement-passphrase!';
  await call('/api/auth/reset-password', 200, { token: reset, newPassword: nextPassword });
  await call('/api/account', 401, undefined, cookie);
  await call('/api/auth/reset-password', 400, { token: reset, newPassword: nextPassword });
  const login2 = await call('/api/auth/sign-in/email', 200, { email, password: nextPassword });
  const cookie2 = login2.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const otherLogin = await call('/api/auth/sign-in/email', 200, { email, password: nextPassword });
  const otherCookie = otherLogin.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const account: { sessions: { id: string; current: boolean }[] } = await (
    await call('/api/account', 200, undefined, cookie2)
  ).json();
  assert.ok(
    account.sessions.every((session) => !Object.hasOwn(session, 'token')),
    'settings must not expose raw session tokens',
  );
  const otherSession = account.sessions.find((session) => !session.current);
  assert.ok(otherSession, 'Expected a second fictional session');
  await call(
    '/api/account',
    200,
    { action: 'revoke', sessionId: otherSession.id, password: nextPassword },
    cookie2,
  );
  await call('/api/account', 401, undefined, otherCookie);
  await call('/api/account', 200, undefined, cookie2);
  await call('/api/auth/sign-out', 200, {}, cookie2);
  await call('/api/account', 401, undefined, cookie2);
  const transientLogin = await call('/api/auth/sign-in/email', 200, {
    email,
    password: nextPassword,
    rememberMe: false,
  });
  const transientCookies = transientLogin.headers.getSetCookie();
  const transientSessionCookie = transientCookies.find((value) => value.includes('session_token='));
  assert.ok(transientSessionCookie, 'Expected session cookie');
  assert.doesNotMatch(
    transientSessionCookie,
    /max-age=/i,
    'remember-me=false must not persist the session cookie',
  );
  await call('/api/auth/sign-out', 200, {}, transientCookies.map((value) => value.split(';')[0]).join('; '));
  const rateEmail = `rate-${randomUUID()}@example.invalid`;
  for (let attempt = 0; attempt < 8; attempt++)
    await call('/api/auth/sign-in/email', 401, { email: rateEmail, password });
  await call('/api/auth/sign-in/email', 429, { email: rateEmail, password });
  console.log(
    `${checks} authentication HTTP/rendering checks passed with fictional data and offline capture.`,
  );
} finally {
  const stopped = new Promise((resolveExit) => server.once('exit', resolveExit));
  server.kill();
  await stopped;
  for (const socket of sockets) socket.destroy();
  await new Promise((resolveClose) => smtp.close(resolveClose));
  console.log('Stopped isolated authentication HTTP server.');
}
