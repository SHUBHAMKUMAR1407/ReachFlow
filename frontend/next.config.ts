import type { NextConfig } from "next";

import { resolve } from 'node:path';

const root = resolve(__dirname, '..');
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
      { source: '/api/:path*', headers: [{key:'Cache-Control',value:'private, no-store'}] },
    ];
  },

};

export default nextConfig;
