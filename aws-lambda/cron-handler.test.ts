import assert from 'node:assert/strict';
import test from 'node:test';
import { lambda_handler, selectEndpoint } from './cron-handler';

test('EventBridge input overrides the rule and defaults to reply checks', () => {
  assert.equal(selectEndpoint({}), 'check-replies');
  assert.equal(
    selectEndpoint({ resources: ['arn:aws:events:region:account:rule/reachflow-followups'] }),
    'followups',
  );
  assert.equal(
    selectEndpoint({ endpoint: 'check-replies', resources: ['rule/follow-ups'] }),
    'check-replies',
  );
});

test('cron validates configuration and sends the token only in the header', async (t) => {
  const previous = process.env;
  process.env = { ...previous, VERCEL_APP_URL: 'app.example.com', CRON_SECRET_TOKEN: '' };
  t.after(() => {
    process.env = previous;
  });
  const http = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://app.example.com/api/cron/followups');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer mock');
    assert.equal(init.redirect, 'error');
    return Response.json({ done: true });
  });
  assert.equal((await lambda_handler({})).statusCode, 500);
  process.env.CRON_SECRET_TOKEN = 'mock';
  assert.equal((await lambda_handler({ endpoint: '../other' })).statusCode, 400);
  assert.equal(http.mock.callCount(), 0);
  const result = await lambda_handler({ endpoint: 'followups' });
  assert.equal(http.mock.callCount(), 1);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body).result, { done: true });
});
