import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  distDir: process.env.ASSETS_TEST_DIST_DIR || '.next',
  serverExternalPackages: ['tesseract.js', '@tesseract.js-data/eng', '@zxing/library'],
  outputFileTracingIncludes: {
    '/api/stocktake-photos': [
      './node_modules/@zxing/library/**/*',
      './node_modules/@tesseract.js-data/eng/4.0.0/**/*',
      './node_modules/bmp-js/**/*',
      './node_modules/idb-keyval/**/*',
      './node_modules/is-url/**/*',
      './node_modules/node-fetch/**/*',
      './node_modules/regenerator-runtime/**/*',
      './node_modules/tesseract.js/**/*',
      './node_modules/tesseract.js-core/**/*',
      './node_modules/ts-custom-error/**/*',
      './node_modules/wasm-feature-detect/**/*',
      './node_modules/zlibjs/**/*',
    ],
  },
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/sw.js', headers: [
        { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
        { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'; connect-src 'self'" },
        { key: 'Service-Worker-Allowed', value: '/' },
      ] },
      { source: '/(.*)', headers: [
      { key: 'X-DNS-Prefetch-Control', value: 'off' },
      { key: 'Cache-Control', value: 'private, no-cache, no-store, max-age=0, must-revalidate' },
    ] }];
  },
};

export default nextConfig;
