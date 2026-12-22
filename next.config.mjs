/**
 * What the page may load. Documents are untrusted and answers render Markdown, so
 * pictures from other sites are refused: loading one could carry document text out.
 * connect-src stays open to https because people enter their own provider addresses,
 * and to localhost for local model servers. jsDelivr serves the optional in-browser
 * picture model (public/clip-worker.js).
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net https://va.vercel-scripts.com${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob: https: http://localhost:* http://127.0.0.1:* ws://localhost:*",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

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
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        ],
      },
    ];
  },
};

export default nextConfig;
