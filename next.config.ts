import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  // Vercel deployment optimizations
  output: 'standalone', // Optimize for serverless deployment
  
  

  // TypeScript errors must fail production builds.
  
  // Ensure proper handling of environment variables
  env: {
    // Public env vars are automatically exposed via NEXT_PUBLIC_ prefix
  },
  
  // Experimental features for better performance
  experimental: {
    // Enable server actions if needed in future
  },
  
  // Image optimization (if using next/image)
  images: {
    domains: [],
    remotePatterns: [],
  },
};

export default nextConfig;
