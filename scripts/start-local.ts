import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from 'pg';
import net from 'node:net';

async function loginReady() {
  try {
    const response = await fetch('http://localhost:3000/api/health/ready', {
      headers: { authorization: 'Bearer ' + process.env.READINESS_TOKEN },
      signal: AbortSignal.timeout(5000),
      redirect: 'manual',
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

async function local() {
  const root = path.resolve(__dirname, '..');
  process.chdir(root);
  const launcherEnv = { ...process.env };
  process.loadEnvFile('.env.local');
  const url = new URL(process.env.DATABASE_URL || '');
  if (
    url.hostname !== '127.0.0.1' ||
    url.port !== '55432' ||
    url.pathname !== '/reachflow' ||
    process.env.AUTH_URL !== 'http://localhost:3000' ||
    process.env.AUTH_MODE !== 'users' ||
    process.env.PERSISTENCE_MODE !== 'postgres' ||
    process.env.AUTH_EMAIL_TRANSPORT !== 'capture'
  ) {
    throw Error('Expected local-only configuration');
  }
  if (await loginReady()) {
    console.log('ReachFlow is already running at http://localhost:3000/login');
    return;
  }
  if (!process.env.LOCALAPPDATA) throw Error('Expected Windows local storage');
  const dir = path.join(process.env.LOCALAPPDATA, 'ReachFlow', 'development');
  const data = path.join(dir, 'data');
  if (!fs.existsSync(path.join(data, 'PG_VERSION'))) throw Error('Local cluster not found');
  const { default: getBinaries } = await import('../node_modules/embedded-postgres/dist/binary.js');
  const tools = await getBinaries();
  const run = (args: string[]) =>
    spawnSync(tools.pg_ctl, args, { stdio: 'ignore', windowsHide: true, timeout: 50000 }).status;
  if (run(['status', '-D', data]) !== 0) {
    if (
      run([
        'start',
        '-D',
        data,
        '-l',
        path.join(dir, 'server.log'),
        '-o',
        '-h 127.0.0.1 -p 55432 -k ""',
        '-w',
        '-t',
        '40',
      ]) !== 0
    )
      throw Error('Cannot start local PostgreSQL');
  }
  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await db.connect();
    const result = await db.query(
      'SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
    );
    if (result.rows[0].n < 10) throw Error('Migration check failed');
  } finally {
    await db.end();
  }
  const free = await new Promise<boolean>((resolve) => {
    const probe = net.createServer();
    probe.on('error', () => resolve(false));
    probe.listen(3000, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
  if (!free) {
    for (let retry = 0; retry < 4; retry++) {
      if (await loginReady()) {
        console.log('ReachFlow ready at http://localhost:3000/login');
        return;
      }
      await new Promise((done) => setTimeout(done, 750));
    }
    throw Error('Port 3000 unavailable');
  }
  console.log('Starting ReachFlow at http://localhost:3000/login');
  const result = spawnSync(
    process.execPath,
    ['scripts/serve.mjs', 'dev', '--hostname', '127.0.0.1'],
    { stdio: 'inherit', env: launcherEnv },
  );
  if (result.status) process.exitCode = 1;
}
local().catch(() => {
  console.error(
    'Cannot start the private database or local server. Check .env.local and ports 55432 / 3000 / 3001.',
  );
  process.exitCode = 1;
});
