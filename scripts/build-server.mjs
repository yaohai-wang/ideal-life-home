import { build } from 'esbuild';

// Keep server code outside dist/: that directory is publicly served by Express.
await build({
  entryPoints: ['server/index.ts'],
  outfile: 'server-dist/index.mjs',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  packages: 'external',
  banner: { js: "process.env.RUN_STATIC ??= '1';" },
});
