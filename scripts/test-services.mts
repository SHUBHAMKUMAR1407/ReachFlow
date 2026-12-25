import { spawn } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';

export const freePort = () => new Promise<number>((resolvePort) => {
  const server = createServer();
  server.listen(0, '127.0.0.1', () => {
    const selected = (server.address() as AddressInfo).port;
    server.close(() => resolvePort(selected));
  });
});

export async function startServices(port: number, env: NodeJS.ProcessEnv) {
  let backendPort = await freePort();
  while (backendPort === port) backendPort = await freePort();
  const backendOrigin = 'http://127.0.0.1:' + backendPort;
  function start(dir: string, selected: number, environment: NodeJS.ProcessEnv) {
    return spawn(process.execPath,
      ['node_modules/next/dist/bin/next', 'start', dir, '--hostname', '127.0.0.1', '--port', String(selected)],
      { env: environment, windowsHide: true, stdio: 'ignore' });
  }
  const backend = start('backend', backendPort, env);
  const frontend = start('frontend', port, { ...process.env, BACKEND_URL: backendOrigin });
  async function stop() {
    await Promise.all([frontend, backend].map(async child => {
      if (child.exitCode !== null) return;
      const stopped = new Promise(resolveExit => child.once('exit', resolveExit));
      child.kill();
      await stopped;
    }));
  }
  return { backendOrigin, stop };
}
