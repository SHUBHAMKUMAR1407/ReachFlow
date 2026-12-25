import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
const [command = 'dev', ...args] = process.argv.slice(2);
process.env.BACKEND_URL ||= 'http://127.0.0.1:3001';
const children = [];
function stop(code) {
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill();
}
for (const [service, port] of [['backend', '3001'], ['frontend', '3000']]) {
  const child = spawn(process.execPath, [next, command, service, '--port', port, ...args], { stdio: 'inherit' });
  children.push(child);
  child.once('exit', code => stop(process.exitCode ?? code ?? 1));
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
