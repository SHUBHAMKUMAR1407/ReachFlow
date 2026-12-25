import assert from 'node:assert/strict';

// Stable empty-workspace fixture. Always consume the full decoded body. Never log cookies.
export async function benchmark(origin: string, cookie: string) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(
    new URL(process.env.REACHFLOW_TEST_DATABASE_URL || '').pathname,
    /^\/reachflow_test_[a-f0-9]{24}$/,
  );
  for (const path of ['/app', '/app/analytics', '/app/contacts', '/app/billing']) {
    const times = [];
    let bytes = 0;
    for (let attempt = 0; attempt < 10; attempt++) {
      const start = performance.now();
      const response = await fetch(origin + path, { headers: { cookie }, redirect: 'manual' });
      assert.equal(response.status, 200);
      bytes = (await response.arrayBuffer()).byteLength;
      if (attempt) times.push(Math.round(performance.now() - start));
    }
    times.sort((a, b) => a - b);
    console.log('P16 BENCH', path, times.join(','), 'median', times[4], 'bytes', bytes);
  }
}
