import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, realpath, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const workspace = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const temporaryRoot = path.join(workspace, '.tmp');
await mkdir(temporaryRoot, { recursive: true });
if ((await realpath(temporaryRoot)) !== temporaryRoot)
  throw new Error('Workspace .tmp must not be a symlink');
const directory = await mkdtemp(path.join(temporaryRoot, 'reachflow-test-'));
// Keep even failed clusters for inspection. No recursive deletion is performed.
await writeFile(path.join(directory, '.gitignore'), '*\n');
const manifest = JSON.parse(
  await readFile(path.join(workspace, 'node_modules/embedded-postgres/package.json'), 'utf8'),
);
if (manifest.version !== '17.7.0-beta.15') throw new Error('Requires embedded-postgres@17.7.0-beta.15');
const port = await new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const selected = (server.address() as import('node:net').AddressInfo).port;
    server.close((error) => (error ? reject(error) : resolve(selected)));
  });
});
const name = `reachflow_test_${randomBytes(12).toString('hex')}`;
const password = randomBytes(32).toString('hex');
const sanitize = (value: unknown) =>
  String(value)
    .replaceAll(password, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[database URL redacted]');
const url = `postgresql://postgres:${password}@127.0.0.1:${port}/${name}`;
// Do not inspect or fall back to any existing database URL.
process.env.DATABASE_URL = url;
process.env.REACHFLOW_TEST_DATABASE_URL = url;
process.env.DIRECT_URL = url;
process.env.SHADOW_DATABASE_URL = url;
process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.GEMINI_API_KEY = '';
process.env.SMTPHOST = '';
process.env.SMTP_HOST = '';
for (const key of Object.keys(process.env)) {
  if (/^(STRIPE_|BILLING_ADMIN_USER_ID$)/i.test(key)) delete process.env[key];
  if (/^AWS_/i.test(key) || /^SMTP(?:_|USER|PASS|PASSWORD|HOST|PORT)/i.test(key)) delete process.env[key];
}
process.env.SMTPHOST = '';
process.env.SMTP_HOST = '';
process.env.AWS_EC2_METADATA_DISABLED = 'true';
process.env.AWS_SHARED_CREDENTIALS_FILE = path.join(directory, 'disabled-aws-credentials');
process.env.AWS_CONFIG_FILE = path.join(directory, 'disabled-aws-config');
process.env.TMP = directory;
process.env.TEMP = directory;
process.env.TMPDIR = directory;
const databaseDir = path.join(directory, 'data');
// Windows initdb can fail when creating parent directories under OneDrive.
await mkdir(databaseDir);
const cluster = new EmbeddedPostgres({
  databaseDir,
  initdbFlags: ['--encoding=UTF8'],
  port,
  user: 'postgres',
  password,
  persistent: true,
  authMethod: 'scram-sha-256',
  createPostgresUser: false,
  postgresFlags: ['-h', '127.0.0.1', '-k', ''],
  onLog: () => {},
  onError: () => console.error('Embedded PostgreSQL reported an error'),
});
let child: ChildProcess | undefined;
let stage = 'initialize cluster';
const abort = () => {
  child?.kill();
};
function run(args: string[], environment: NodeJS.ProcessEnv = process.env) {
  return new Promise<void>((resolve, reject) => {
    const processHandle = spawn(process.execPath, args, {
      cwd: workspace,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child = processHandle;
    for (const stream of [processHandle.stdout, processHandle.stderr]) {
      let pending = '';
      const output = (line: string) => console.log(sanitize(line));
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) output(line);
      });
      stream.on('end', () => {
        if (pending) output(pending);
      });
    }
    processHandle.once('error', (error: NodeJS.ErrnoException) =>
      reject(new Error(`Unable to start subprocess: ${error.code ?? 'unknown'}`)),
    );
    processHandle.once('exit', (code, signal) => {
      child = undefined;
      if (code === 0) resolve();
      else reject(new Error(`Child failed (${signal ?? code})`));
    });
  });
}
try {
  await cluster.initialise();
  stage = 'start cluster';
  await cluster.start();
  stage = 'verify server and create database';
  const admin = cluster.getPgClient('postgres', '127.0.0.1');
  try {
    await admin.connect();
    const { rows } = await admin.query('SHOW server_version');
    console.log(`Real PostgreSQL ${rows[0].server_version}; embedded-postgres ${manifest.version}`);
    if (!/^17\.7(?:\D|$)/.test(rows[0].server_version)) throw new Error('Expected PostgreSQL 17.7');
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  // Explicit disposable config avoids loading application dotenv/config code.
  const config = path.join(directory, 'prisma.config.ts');
  await writeFile(
    config,
    `export default ${JSON.stringify({ schema: path.join(workspace, 'prisma/schema.prisma'), migrations: { path: path.join(workspace, 'prisma/migrations') }, datasource: { url } })};\n`,
    { mode: 0o600 },
  );
  const prisma = path.join(workspace, 'node_modules/prisma/build/index.js');
  stage = 'Prisma migrate deploy';
  await run([prisma, 'migrate', 'deploy', '--config', config]);
  stage = 'Prisma migrate status';
  await run([prisma, 'migrate', 'status', '--config', config]);
  stage = 'Prisma second migrate deploy';
  await run([prisma, 'migrate', 'deploy', '--config', config]);
  stage = 'Prisma schema drift check';
  await run([
    prisma,
    'migrate',
    'diff',
    '--config',
    config,
    '--from-config-datasource',
    '--to-schema',
    path.join(workspace, 'prisma/schema.prisma'),
    '--exit-code',
  ]);
  // Seed flags apply only to these child processes; parent/test flags stay intact.
  const seedEnvironment = {
    ...process.env,
    NODE_ENV: 'development' as const,
    REACHFLOW_ALLOW_SEED: 'true',
    DATABASE_URL: url,
    REACHFLOW_TEST_DATABASE_URL: url,
    DIRECT_URL: url,
  };
  for (let pass = 1; pass <= 2; pass++) {
    stage = `fictional local seed pass ${pass}`;
    await run(['--conditions=react-server', '--import', 'tsx', 'prisma/seed.ts'], seedEnvironment);
    stage = `verify seed pass ${pass} created no EmailJobs`;
    const check = cluster.getPgClient(name, '127.0.0.1');
    try {
      await check.connect();
      const { rows } = await check.query('SELECT count(*)::int AS count FROM "EmailJob"');
      if (rows[0].count !== 0) throw new Error('Fictional seed unexpectedly created email delivery jobs');
    } finally {
      await check.end();
    }
  }
  console.log('Migration status, repeat deploy, schema drift and two job-free seed passes verified.');
  stage = 'database integration tests';
  const tests = (await readdir(path.join(workspace, 'tests/database')))
    .filter((file) => file.endsWith('.test.ts'))
    .sort();
  if (!tests.length) throw new Error('No database integration tests found');
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  await run([
    '--conditions=react-server',
    '--import',
    'tsx',
    '--test',
    ...tests.map((file) => `tests/database/${file}`),
  ]);
  if (process.env.REACHFLOW_TEST_HTTP === 'true') {
    stage = 'offline authentication HTTP smoke';
    await run(['--import', 'tsx', 'scripts/test-auth-http.mts']);
    await run(['--import', 'tsx', 'scripts/test-dashboard-operator-http.mts']);
  }
} catch (error) {
  const detail =
    error instanceof Error ? `${'code' in error ? `${error.code}: ` : ''}${error.message}` : String(error);
  console.error(`Database integration harness failed during ${stage}: ${sanitize(detail)}`);
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', abort);
  process.removeListener('SIGTERM', abort);
  try {
    await cluster.stop();
  } catch {
    console.error('Unable to stop disposable PostgreSQL cluster');
    process.exitCode = 1;
  }
  console.log(`Stopped disposable cluster; retained ${directory}`);
}
// embedded-postgres installs an async exit hook; pass failures explicitly so
// that hook cannot turn a natural exit with process.exitCode into success.
if (process.exitCode) process.exit(process.exitCode);
