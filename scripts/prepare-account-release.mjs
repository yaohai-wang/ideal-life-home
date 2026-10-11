import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, relative, basename } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'deployment');
await mkdir(output, { recursive: true });
const source = await mkdtemp(join(output, 'account-source-'));
try {
  const entries = ['src', 'server', 'public', 'scripts', 'docs/account-setup.md', 'index.html',
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'vite.config.ts',
    'vitest.config.ts', 'playwright.config.ts', 'Dockerfile', '.dockerignore', '.env.example'];
  for (const entry of entries) {
    await cp(join(root, entry), join(source, entry), { recursive: true, filter: path => {
      const name = basename(path);
      return name !== '.DS_Store' && !name.endsWith('generation.json') && (!name.startsWith('.env') || name === '.env.example');
    } });
  }
  const files = [];
  async function inspect(directory) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) await inspect(path);
      else if (item.isFile()) files.push({ path: relative(source, path), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
      else throw new Error('Deployment source cannot include symbolic links');
    }
  }
  await inspect(source);
  const archive = join(output, 'account-release.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', source, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const bytes = await readFile(archive);
  const manifest = { archive: 'account-release.tar.gz', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, files: files.sort((a, b) => a.path.localeCompare(b.path)) };
  await writeFile(join(output, 'account-release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Prepared ${files.length} source files, ${(bytes.length / 1024 / 1024).toFixed(2)} MiB; private environment, records, and test artifacts excluded.`);
} finally {
  await rm(source, { recursive: true, force: true });
}
