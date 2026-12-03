import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
];

const nextConfig: NextConfig = {
  // Self-hosted: a small Node server for the Docker image (see Dockerfile).
  output: 'standalone',
  // `pnpm qa` runs its own dev server next to `pnpm dev` / the Playwright server; Next.js allows one dev server per
  // build directory, so it builds into .next-qa (NEXT_DIST_DIR). Unset everywhere else.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // File tracing copies sharp's .node binary but not the libvips libraries it loads (pnpm keeps them in separate
  // @img/* packages), and next/image then silently serves originals. Ship the installed platform's packages whole.
  outputFileTracingIncludes: {
    '*': ['./node_modules/.pnpm/@img+sharp-*/**/*'],
  },
  poweredByHeader: false,
  reactStrictMode: true,
  // The dev-tools badge would be drawn into reference renders and parity screenshots.
  devIndicators: false,
  // Caddy compresses (zstd/brotli/gzip) wherever the site is served or measured: production, staging and `pnpm perf`
  // (scripts/perf/Caddyfile). Next.js's own gzip would reach the browser instead of Caddy's brotli (Caddy does not
  // re-encode an encoded response), so it is off unless NEXT_COMPRESS=true (a server without a proxy in front).
  compress: process.env.NEXT_COMPRESS === 'true',

  experimental: {
    // There is no top-level layout (one root layout per CSS document), so unmatched URLs use app/global-not-found.tsx.
    globalNotFound: true,
  },

  turbopack: {
    rules: {
      // The design CSS (src/styles/**): Lightning CSS keeps only `-webkit-backdrop-filter` when the standard
      // declaration comes first, so Chrome lost every glass blur. This loader puts each such pair in the order Lightning
      // CSS handles (scripts/build/css-prefix-order-loader.cjs); the files themselves stay byte-identical.
      '*.css': {
        condition: { path: /^src\/styles\// },
        loaders: [fileURLToPath(new URL('./scripts/build/css-prefix-order-loader.cjs', import.meta.url))],
        as: '*.css',
      },
    },
  },

  images: {
    // `pnpm qa` compares pixels with the reference render, which shows the original files: its dev server sets
    // QA_UNOPTIMIZED_IMAGES=1 so next/image serves them unchanged. Never set in production.
    unoptimized: process.env.QA_UNOPTIMIZED_IMAGES === '1',
    formats: ['image/avif', 'image/webp'],
    qualities: [75],
    // Only media from MEDIA_ROOT (served at /media) and the brand files are optimised.
    localPatterns: [{ pathname: '/media/**' }, { pathname: '/brand/**' }],
    // Uploaded media get a new file name when replaced, so optimised copies can be kept for a month.
    minimumCacheTTL: 2678400,
  },

  async redirects() {
    return [{ source: '/admin', destination: '/admin/dashboard', permanent: false }];
  },

  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Font files live under a versioned folder (/fonts/<package>-<version>/…), so they never change in place.
      { source: '/fonts/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      { source: '/brand/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }] },
      { source: '/admin/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
      { source: '/dev/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    ];
  },
};

export default withNextIntl(nextConfig);
