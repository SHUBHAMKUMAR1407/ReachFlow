import test from 'node:test';
import assert from 'node:assert/strict';
import load from './helpers/load-ts';
const env = {
  TRACKING_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
  NEXT_PUBLIC_BASE_URL: 'https://reachflow.example',
};
const tracking = load('src/lib/tracking.ts', {}, env);
const args: [string, string, string] = ['message-123', 'sheet_123456789', 'Outreach'];

function params(action: 'open' | 'click' = 'open', target?: string) {
  return new URL(tracking.createTrackingUrl(action, ...args, target)).searchParams;
}

test('signed tracking binds recipient, sheet, tab, action and redirect destination', () => {
  const signed = params('click', 'https://example.com/path?hello=world&other=%25');
  assert.equal(signed.get('sig'), '453920a836ee93a5fdebfc2957e7ffd20bd2e8400bf92e204fd046140bfcd2ab');
  const claims = tracking.verifyTrackingParameters('click', signed);
  assert.ok(claims);
  assert.equal(claims.emailId, args[0]);
  assert.equal(claims.sheetId, args[1]);
  assert.equal(claims.target, 'https://example.com/path?hello=world&other=%25');
  for (const [field, value] of [
    ['emailId', 'other'],
    ['sheetId', 'another_sheet_1234'],
    ['sheetName', 'Other'],
    ['url', 'https://attacker.example/'],
    ['v', '2'],
  ]) {
    const tampered = new URLSearchParams(signed);
    tampered.set(field, value);
    assert.equal(tracking.verifyTrackingParameters('click', tampered), null);
  }
  assert.equal(tracking.verifyTrackingParameters('open', signed), null);
});

test('tracking rejects unsigned, duplicate, malformed, unsafe and missing-key inputs', () => {
  assert.equal(
    tracking.verifyTrackingParameters('open', new URLSearchParams({ emailId: args[0], sheetId: args[1] })),
    null,
  );
  const duplicate = params();
  duplicate.append('sheetId', args[1]);
  assert.equal(tracking.verifyTrackingParameters('open', duplicate), null);
  const invalid = params();
  invalid.set('sig', 'z'.repeat(64));
  assert.equal(tracking.verifyTrackingParameters('open', invalid), null);
  for (const target of ['javascript:alert(1)', 'https://user:pass@example.com/']) {
    assert.throws(() => tracking.createTrackingUrl('click', ...args, target));
  }
  const unconfigured = load('src/lib/tracking.ts');
  assert.equal(unconfigured.verifyTrackingParameters('open', params()), null);
  assert.throws(() => unconfigured.createTrackingUrl('open', ...args));
});

test('HTML tracking preserves personalization and binds decoded link entities', () => {
  const html = '<a href="https://example.com/?a=1&amp;b=2">Hello {{firstName}}</a>';
  const output = tracking.wrapTrackingLinks(html, ...args);
  const href = /href="([^"]+)"/.exec(output)![1].replaceAll('&amp;', '&');
  assert.equal(
    tracking.verifyTrackingParameters('click', new URL(href).searchParams)?.target,
    'https://example.com/?a=1&b=2',
  );
  assert.ok(output.includes('{{firstName}}'));
  assert.ok(tracking.appendTrackingPixel('<body>Message</body>', ...args).includes('/api/trk/open?'));
  assert.ok(tracking.addTrackingViewLink('<body>Message</body>', ...args).includes('View in browser'));
});

class NextResponse {
  static json(body: unknown, init?: ResponseInit) {
    return new Response(JSON.stringify(body), {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });
  }
  static redirect(target: string, init?: ResponseInit) {
    return new Response(null, { ...init, headers: { ...init?.headers, Location: target } });
  }
}

test('tracking handlers never write or redirect unsigned/tampered requests', async () => {
  let writes = 0;
  const dependencies = {
    'next/server': { NextResponse },
    '@/lib/sheets': {
      markSeen: async () => {
        writes++;
        return true;
      },
    },
  };
  const open = load('backend/src/app/api/trk/open/route.ts', dependencies, env);
  const click = load('backend/src/app/api/trk/click/route.ts', dependencies, env);
  const unsafe = new Request('https://reachflow.example/api/trk/open?emailId=forged&sheetId=arbitrary_sheet');
  assert.equal((await open.GET(unsafe)).status, 200);
  assert.equal(writes, 0);
  assert.equal(
    (await click.GET(new Request('https://reachflow.example/api/trk/click?url=https://attacker.example')))
      .status,
    403,
  );
  assert.equal(writes, 0);
  const valid = tracking.createTrackingUrl('click', ...args, 'https://example.com/');
  const response = await click.GET(new Request(valid));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), 'https://example.com/');
  assert.equal(writes, 1);
  assert.equal((await open.GET(new Request(tracking.createTrackingUrl('open', ...args)))).status, 200);
  assert.equal(writes, 2);
});
