import { build } from 'esbuild';
import path from 'node:path';

const handlers = {
  cron: 'aws-lambda/cron-handler.ts',
  processor: 'email-campaign/lambda_processor/handler.ts',
  sender: 'email-campaign/email_sender/app.ts',
};

async function bundle() {
  const [, , target, directory] = process.argv;
  if (target && !Object.hasOwn(handlers, target)) throw new Error('Unknown Lambda target');
  for (const [name, entry] of Object.entries(handlers)) {
    if (target && name !== target) continue;
    await build({
      entryPoints: [path.resolve(entry)],
      tsconfig: path.resolve('tsconfig.json'),
      outdir: directory || path.join('dist', name),
      platform: 'node',
      target: 'node22',
      bundle: true,
      format: 'cjs',
      logLevel: 'info',
    });
  }
}

bundle().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Worker build failed');
  process.exitCode = 1;
});
