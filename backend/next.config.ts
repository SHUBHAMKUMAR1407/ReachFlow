import type { NextConfig } from "next";

import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const root = resolve(__dirname, '..');
// The local setup helpers write to the repository root.
if (process.env.NODE_ENV === 'development') {
  for (const file of ['.env.local', '.env']) {
    const fullPath = resolve(root, file);
    if (existsSync(fullPath)) process.loadEnvFile(fullPath);
  }
}

const nextConfig: NextConfig = {
  turbopack: { root },
  outputFileTracingRoot: root,
  output: 'standalone',
  poweredByHeader: false,
  logging: { incomingRequests: { ignore: [/^\/api\/(?:gmail\/callback|auth\/callback\/google)(?:\?|$)/] } },
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        { key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'" },
      ] },
      { source: '/ui/:path*', headers: [{key:'Cache-Control',value:'private, no-store'}] },
      { source: '/api/:path*', headers: [{key:'Cache-Control',value:'private, no-store'}] },
    ];
  },

};

export default nextConfig;
