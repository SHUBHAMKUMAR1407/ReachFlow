// Local-only CDP checks. This harness is invoked by the synthetic auth script after offline registration.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

interface ProtocolReply {
  error?: unknown;
  result: {
    exceptionDetails?: unknown;
    result: { value: unknown };
    data: string;
    node: { attributes?: string[]; nodeName: string };
    nodes: {
      backendDOMNodeId?: number;
      ignored: boolean;
      role?: { value: string };
      name?: { value: string };
    }[];
  };
}

export async function browserChecks(origin: string, email: string, password: string, draftId: string) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(email, /@example\.invalid$/);
  assert.match(
    new URL(process.env.REACHFLOW_TEST_DATABASE_URL || '').pathname,
    /^\/reachflow_test_[0-9a-f]{24}$/,
  );
  const binary = [
    process.env.REACHFLOW_TEST_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
  ].find((p) => p && existsSync(p));
  assert.ok(binary, 'Set REACHFLOW_TEST_BROWSER to a local Chromium executable');
  await mkdir('.tmp', { recursive: true });
  const profile = await mkdtemp(path.resolve('.tmp', 'browser-'));
  const browser = spawn(
    binary,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--disable-default-apps',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--no-first-run',
      '--disable-component-update',
      '--no-default-browser-check',
      '--no-proxy-server',
      '--no-pings',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir=' + profile,
      'about:blank',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  let socket: WebSocket | undefined;
  try {
    let debugPort;
    for (let i = 0; i < 100; i++) {
      try {
        debugPort = Number((await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
        break;
      } catch {
        await delay(150);
      }
    }
    assert.ok(debugPort, 'Chromium startup failed');
    const pages = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
    const page = pages.find(
      (page: { type: string; url: string }) => page.type === 'page' && page.url === 'about:blank',
    );
    assert.ok(page?.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:'));
    const connection = new WebSocket(page.webSocketDebuggerUrl);
    socket = connection;
    await new Promise<void>((resolve, reject) => {
      connection.onopen = () => resolve();
      connection.onerror = reject;
    });
    let seq = 0;
    const pending = new Map<number, (reply: ProtocolReply) => void>();
    const failures: string[] = [];
    const issues: string[] = [];
    connection.onmessage = ({ data }) => {
      const reply = JSON.parse(data);
      if (
        reply.method === 'Network.responseReceived' &&
        reply.params.response.url.startsWith(origin + '/api/auth/sign-in/email')
      )
        console.log('P16 browser login status', reply.params.response.status);
      if (reply.method === 'Runtime.exceptionThrown') failures.push('runtime');
      if (!pending.has(reply.id)) return;
      pending.get(reply.id)?.(reply);
      pending.delete(reply.id);
    };
    async function send(method: string, params = {}) {
      const id = ++seq;
      const res = await new Promise<ProtocolReply>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Browser timed out at ' + method)), 18000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        connection.send(JSON.stringify({ id, method, params }));
      });
      if (res.error) throw Error('Browser rejected ' + method);
      return res.result;
    }
    async function run(expression: string) {
      const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (answer.exceptionDetails) throw Error('Page script failed');
      return answer.result.value;
    }
    async function wait(expression: string) {
      for (let i = 0; i < 55; i++) {
        if (await run(expression)) return;
        await delay(180);
      }
      throw Error('Browser state timeout for ' + (await run('location.pathname')));
    }
    async function load(route: string) {
      const target = origin + route;
      await send('Page.navigate', { url: target });
      await wait(
        `location.pathname===${JSON.stringify(new URL(target).pathname)} && document.readyState==='complete' && document.body.innerText.trim().length > 20`,
      );
      await delay(330);
    }
    const viewport = (width: number) =>
      send('Emulation.setDeviceMetricsOverride', {
        width,
        height: width === 390 ? 844 : 960,
        deviceScaleFactor: 1,
        mobile: width === 390,
      });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['https://*', 'http://localhost:*'] });
    await viewport(1366);
    await load('/');
    await run("document.querySelector('a[href$=pricing]')?.click()");
    await wait("location.pathname==='/pricing' && !!document.querySelector('[aria-pressed=true]')");
    await load('/pricing');
    assert.ok(
      await run(
        "[...document.querySelectorAll('a[href]')].every(l=>!l.getAttribute('href').startsWith('#') || !!document.getElementById(l.hash.slice(1)))",
      ),
    );
    await run("document.querySelector('button[aria-pressed=false]')?.focus()");
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Tab',
      code: 'Tab',
      windowsVirtualKeyCode: 9,
    });
    assert.ok(await run('document.activeElement!==document.body'));
    await run("document.querySelector('[aria-pressed=false]').click()");
    await wait(
      "Array.from(document.querySelectorAll('button[aria-pressed=true]')).some(b=>/annual/i.test(b.textContent))",
    );
    for (const route of ['/register', '/forgot-password', '/reset-password', '/verify-email', '/login']) {
      await load(route);
      const widths = [];
      for (const width of [1366, 768, 390]) {
        await viewport(width);
        await delay(150);
        widths.push(await run('document.documentElement.scrollWidth-innerWidth'));
      }
      console.log('P16 public route', route, widths.join(','));
    }
    await viewport(1366);
    const type = async (selector: string, text: string) => {
      assert.ok(await run(`!!document.querySelector(${JSON.stringify(selector)})`), 'Input unavailable');
      await run(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await send('Input.insertText', { text });
    };
    await type('#email', email);
    await type('input[type=password]', password);
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
    });
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
    });
    await delay(750);
    if (await run("location.pathname==='/login' && !document.querySelector('[role=alert]')")) {
      await run("document.querySelector('form').requestSubmit()");
    }
    try {
      await wait(
        "location.pathname==='/onboarding' && !!document.querySelector('#workspace option:checked')?.value",
      );
    } catch {
      console.log(
        'P16 login form',
        await run(
          "({alert:!!document.querySelector('[role=alert]'),hasEmail:!!document.querySelector('#email')?.value,hasPassword:!!document.querySelector('input[type=password]')?.value,options:document.querySelectorAll('#workspace option').length})",
        ),
      );
      throw Error('Check onboarding');
    }
    console.log('P16 Chrome keyboard login, onboarding and pricing toggle passed');
    for (const route of [
      '/',
      '/pricing',
      '/onboarding',
      '/settings',
      '/app',
      '/app/campaigns',
      '/app/campaigns/new',
      '/app/campaigns/setup',
      '/app/campaigns/' + draftId,
      '/app/campaigns/' + draftId + '/edit?design=true',
      '/app/contacts',
      '/app/lists',
      '/app/templates',
      '/app/inbox',
      '/app/automation',
      '/app/automation?flow=new',
      '/app/analytics',
      '/app/integrations',
      '/app/suppression',
      '/app/settings',
      '/app/settings/sending',
      '/app/team',
      '/app/billing',
    ]) {
      await viewport(1366);
      try {
        await load(route);
      } catch {
        console.log(
          'P16 failed route',
          route.replace(draftId, ':id'),
          await run('location.pathname'),
          await run('document.title.slice(0,48)'),
        );
        throw Error('Page check failed');
      }
      if (route === '/app/billing') {
        assert.ok(
          await run(
            "!!document.querySelector('progress') && document.querySelectorAll('progress').length>=5",
          ),
        );
        assert.ok(
          await run("Array.from(document.querySelectorAll('article button')).every(button=>button.disabled)"),
        );
      }
      if (route === '/app/team') {
        await run(
          "Array.from(document.querySelectorAll('button')).find(b=>/invite member/i.test(b.textContent))?.click()",
        );
        await wait("!!document.querySelector('dialog[open] input[type=email]')");
        await send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await wait("!document.querySelector('dialog[open]')");
        await run(
          "Array.from(document.querySelectorAll('button')).find(b=>/permissions/i.test(b.textContent))?.click()",
        );
        await wait("!!document.querySelector('table[aria-label*=permissions]')");
      }
      if (route === '/app/team') {
        await run(
          "Array.from(document.querySelectorAll('button')).find(b=>/members/i.test(b.textContent))?.click()",
        );
        await wait("!!document.querySelector('table[aria-label=Members]')");
      }
      const results = [];
      for (const width of [1366, 768, 390]) {
        await viewport(width);
        await delay(145);
        const metrics = (await run(`({
          extra:document.documentElement.scrollWidth-innerWidth,
          failed:/Application error|temporarily unavailable\. Please|Something went wrong|Internal Server Error/.test(document.body.innerText),
          images:[...document.images].filter(img=>img.complete&&!img.naturalWidth&&img.src.startsWith(location.origin)).length
        })`)) as { extra: number; images: number; failed: boolean; unnamed: number };
        const ax = await send('Accessibility.getFullAXTree');
        const missing = ax.nodes.filter(
          (node) =>
            !node.ignored &&
            [
              'button',
              'link',
              'textbox',
              'combobox',
              'checkbox',
              'searchbox',
              'switch',
              'radiobutton',
            ].includes(node.role?.value ?? '') &&
            !node.name?.value,
        );
        metrics.unnamed = missing.length;
        if (missing.length) {
          const sample = [];
          for (const control of missing.slice(0, 4)) {
            if (!control.backendDOMNodeId) continue;
            const { node } = await send('DOM.describeNode', { backendNodeId: control.backendDOMNodeId });
            const attrs = node.attributes ?? [];
            const cls = attrs.indexOf('class');
            sample.push(node.nodeName + (cls < 0 ? '' : '.' + attrs[cls + 1].split(' ')[0].slice(0, 50)));
          }
          console.log('P16 AX', route.replace(draftId, ':id'), width, sample.join(','));
        }
        if (metrics.failed || metrics.extra > 1 || metrics.images || metrics.unnamed)
          issues.push(route.replace(draftId, ':id') + ' @' + width);
        results.push(metrics);
        if (
          process.env.REACHFLOW_QA_SCREENSHOTS === 'true' &&
          ['/pricing', '/app', '/app/billing', '/app/team'].includes(route) &&
          width !== 768
        ) {
          const shot = await send('Page.captureScreenshot', { format: 'png' });
          await writeFile(
            path.join(profile, 'qa' + route.replaceAll('/', '-') + '-' + width + '.png'),
            Buffer.from(shot.data, 'base64'),
          );
        }
      }
      console.log(
        'P16 UI',
        route.replace(draftId, ':id'),
        results.map((m) => [m.extra, m.unnamed, m.images, Number(m.failed)].join('/')).join(' '),
      );
      if (route === '/app') {
        await run("document.querySelector('.rf-dash-mobile-trigger')?.click()");
        await wait("!!document.querySelector('[role=dialog]')");
        await send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await wait("!document.querySelector('[role=dialog]')");
      }
      if (route === '/app/templates') {
        await run("document.querySelector('button[aria-label^=Preview]')?.click()");
        await wait("!!document.querySelector('[role=dialog],dialog[open]')");
        await send('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Escape',
          code: 'Escape',
          windowsVirtualKeyCode: 27,
        });
        await wait("!document.querySelector('[role=dialog],dialog[open]')");
      }
    }
    console.log('P16 UI runtime exceptions', failures.length);
    assert.equal(failures.length, 0);
    assert.deepEqual(issues, [], 'Viewport or accessibility findings: ' + issues.join(', '));
  } finally {
    try {
      socket?.send(JSON.stringify({ id: 100000, method: 'Browser.close' }));
    } catch {
      /* Browser stopped. */
    }
    socket?.close();
    await delay(450);
    if (browser.exitCode === null) browser.kill();
    console.log('P16 closed browser fixture', path.basename(profile));
  }
}
