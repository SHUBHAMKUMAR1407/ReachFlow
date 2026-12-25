import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

function command(executable: string, args: string[], cwd = process.cwd(), capture = false) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error || result.status !== 0) throw new Error(executable + ' failed');
  return result.stdout?.trim();
}

function monitor() {
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
  const stack = process.env.STACK_NAME || 'reachflow-campaign-stack';
  function output(key: string) {
    return command(
      'aws',
      [
        'cloudformation',
        'describe-stacks',
        '--stack-name',
        stack,
        '--region',
        region,
        '--query',
        "Stacks[0].Outputs[?OutputKey=='" + key + "'].OutputValue | [0]",
        '--output',
        'text',
      ],
      process.cwd(),
      true,
    );
  }
  const queue = process.env.QUEUE_URL || output('CampaignQueueUrl');
  const dlq = process.env.DLQ_URL || output('CampaignDLQUrl');
  const worker = process.env.LAMBDA_FUNCTION || output('CampaignProcessorFunctionName');
  if (!queue || !dlq || !worker || [queue, dlq, worker].includes('None'))
    throw new Error('Missing stack outputs');
  for (const url of [queue, dlq]) {
    command('aws', [
      'sqs',
      'get-queue-attributes',
      '--queue-url',
      url,
      '--attribute-names',
      'All',
      '--region',
      region,
      '--output',
      'json',
    ]);
  }
  command('aws', [
    'logs',
    'tail',
    '/aws/lambda/' + worker,
    '--region',
    region,
    '--since',
    '10m',
    '--format',
    'short',
  ]);
  command('aws', [
    'lambda',
    'get-function',
    '--function-name',
    worker,
    '--region',
    region,
    '--query',
    'Configuration.[FunctionName,LastModified,Runtime,Timeout,MemorySize]',
    '--output',
    'table',
  ]);
}

function deploySam() {
  const { VERCEL_APP_URL, CRON_SECRET_TOKEN } = process.env;
  if (!VERCEL_APP_URL || !CRON_SECRET_TOKEN) throw new Error('Set VERCEL_APP_URL and CRON_SECRET_TOKEN');
  const cwd = path.resolve('aws-lambda');
  command('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'], cwd, true);
  command('sam', ['build'], cwd);
  command(
    'sam',
    [
      'deploy',
      '--stack-name',
      'reachflow-stack',
      '--parameter-overrides',
      'ParamVercelAppUrl=' + VERCEL_APP_URL.replace(/^https?:\/\//, ''),
      'ParamCronSecretToken=' + CRON_SECRET_TOKEN,
      '--capabilities',
      'CAPABILITY_IAM',
      '--confirm-changeset',
    ],
    cwd,
  );
}

function updateCron(name = 'reachflow-cron-handler', region = 'us-east-1') {
  const args = ['--function-name', name, '--region', region];
  const runtime = command(
    'aws',
    ['lambda', 'get-function-configuration', ...args, '--query', 'Runtime', '--output', 'text'],
    process.cwd(),
    true,
  );
  if (runtime !== 'nodejs22.x') throw new Error('Use SAM to migrate the cron runtime and code together');
  const dir = mkdtempSync(path.join(tmpdir(), 'reachflow-cron-'));
  try {
    command(process.execPath, ['--import', 'tsx', 'scripts/build-workers.ts', 'cron', dir]);
    command('zip', ['-q', 'function.zip', 'cron-handler.js'], dir);
    command(
      'aws',
      [
        'lambda',
        'update-function-code',
        ...args,
        '--zip-file',
        'fileb://function.zip',
        '--query',
        'LastModified',
        '--output',
        'text',
      ],
      dir,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

try {
  switch (process.argv[2]) {
    case 'monitor':
      monitor();
      break;
    case 'sam':
      deploySam();
      break;
    case 'update':
      updateCron(process.argv[3], process.argv[4]);
      break;
    default:
      throw new Error('Choose monitor, sam or update');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'AWS command failed');
  process.exitCode = 1;
}
