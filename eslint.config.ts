import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  { settings: { next: { rootDir: ['frontend/', 'backend/'] } } },
  globalIgnores([
    'dist/**',
    '**/.aws-sam/**',
    'node_modules/**',
    '**/.next/**',
    'out/**',
    'build/**',
    '**/next-env.d.ts',
    'src/generated/prisma/**',
    '.tmp/**',
  ]),
]);
