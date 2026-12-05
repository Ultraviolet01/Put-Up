'use strict';
// Bundles src/browser.js (with the pm-AMM SDK and web3.js) into app/live.bundle.js.
const path = require('path'); const esbuild = require('esbuild');
// PUTUP_CLAIMS and PUTUP_OUT let a test build use another claims file and output path.
const claimsOverride = { name: 'claims', setup(b) { if (process.env.PUTUP_CLAIMS) b.onResolve({ filter: /claims\.json$/ }, () => ({ path: path.resolve(process.env.PUTUP_CLAIMS) })); } };
esbuild.build({ plugins: [claimsOverride], entryPoints: [path.join(__dirname, '..', 'src', 'browser.js')], bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true,
  mainFields: ['browser', 'main', 'module'], conditions: ['browser'], alias: { process: path.join(__dirname, '..', 'src', 'empty-process.cjs'), fs: path.join(__dirname, '..', 'src', 'empty.cjs') }, define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  outfile: process.env.PUTUP_OUT || path.join(__dirname, '..', '..', '..', 'app', 'live.bundle.js'), logLevel: 'info' }).catch(() => process.exit(1));
