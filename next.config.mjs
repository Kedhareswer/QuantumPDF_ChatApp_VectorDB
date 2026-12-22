/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  // External packages that should not be bundled
  serverExternalPackages: ['@llamaindex/liteparse', 'sharp'],
  // Trace liteparse's native binary and libpdfium into the serverless function:
  // they are loaded by a computed name the tracer cannot see, and without them
  // extraction silently falls back to unpdf, which cannot read scans.
  // Skipped on Windows, where only a local `next start` runs and resolves them
  // from node_modules directly.
  ...(process.platform === 'win32'
    ? {}
    : {
        outputFileTracingIncludes: {
          '/api/pdf/extract': ['./node_modules/@llamaindex/liteparse-linux-x64-gnu/*'],
        },
      }),
  // Turbopack config (Next.js 16 default)
  turbopack: {},
  experimental: {
    // Enable experimental features if needed
  },
  // Configure page extensions
  pageExtensions: ['tsx', 'ts', 'jsx', 'js'],
  // Simplified webpack config - only essential polyfills
  webpack: (config, { isServer }) => {
    // Only add Node.js polyfills for client-side
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        dns: false,
        child_process: false,
        worker_threads: false,
      };
    }

    return config;
  },
  // Security headers (API routes stay same-origin by default)
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default nextConfig;
