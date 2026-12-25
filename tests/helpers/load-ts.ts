import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const loadDependency = createRequire(__filename);

// These modules execute with local stubs for the request, response and provider APIs.
type Route = Record<'POST' | 'GET', (req: Request) => Promise<Response>>;
interface Modules {
  'src/lib/auth/body.ts': {
    boundedText: (request: Pick<Request, 'headers' | 'body'>, limit: number) => Promise<string | null>;
  };
  'src/lib/sns-validator.ts': { verifySnsSignature: (payload: Record<string, unknown>) => Promise<boolean> };
  'src/lib/sqs.ts': { enqueueCampaignJob: (job: Record<string, unknown>) => Promise<{ success: boolean }> };
  'frontend/src/proxy.ts': Modules['backend/src/proxy.ts'];
  'backend/src/proxy.ts': {
    proxy: (req: {
      nextUrl: URL;
      method: string;
      headers: Map<string, string | undefined>;
    }) => Promise<{ status: number; body: { configured?: boolean } }>;
  };
  'src/lib/tracking.ts': typeof import('@/lib/tracking');
  'src/lib/input-validation.ts': typeof import('@/lib/input-validation');
  'src/lib/database/credentials.ts': typeof import('@/lib/database/credentials');
  'backend/src/app/api/cron/check-replies/route.ts': {
    GET(request: Pick<Request, 'headers'>): Promise<{
      status: number;
      body: {
        results: {
          campaigns: {
            results: {
              checked: number;
              found: number;
              marked: number;
              errors: string[];
              error?: string;
            };
          }[];
        };
      };
    }>;
    POST: Route['POST'];
  };
}
export default function load<File extends string>(
  file: File,
  dependencies: Record<string, unknown> = {},
  env: Record<string, string | undefined> = {},
  extras: Record<string, unknown> = {},
): File extends keyof Modules ? Modules[File] : Route {
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(
    source,
    {
      exports,
      require: (name: string) => {
        if (Object.hasOwn(dependencies, name)) return dependencies[name];
        // This harness models server-side execution; Next.js enforces the actual import guard.
        if (name === 'server-only') return {};
        if (name.startsWith('@/')) {
          const base = path.join('src', name.slice(2));
          const resolved = [base + '.ts', base + '.tsx', path.join(base, 'index.ts')].find((file) =>
            fs.existsSync(file),
          );
          if (!resolved) throw new Error(`Unable to resolve test module: ${name}`);
          return load(resolved, dependencies, env, extras);
        }
        if (name.startsWith('.')) {
          const base = path.resolve(path.dirname(file), name);
          const resolved = [base + '.ts', base + '.tsx', path.join(base, 'index.ts')].find((candidate) =>
            fs.existsSync(candidate),
          );
          if (resolved) return load(resolved, dependencies, env, extras);
        }
        return loadDependency(name);
      },
      process: { env },
      Buffer,
      URL,
      URLSearchParams,
      AbortSignal,
      Headers,
      Response,
      Request,
      console,
      ...extras,
    },
    { filename: file },
  );
  return exports as File extends keyof Modules ? Modules[File] : Route;
}
