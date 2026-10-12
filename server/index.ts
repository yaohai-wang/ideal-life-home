import { config as loadEnvironment } from 'dotenv';
import express from 'express';
import OpenAI from 'openai';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createAIService, modelRouting } from './ai';
import { createApp } from './app';
import { createAiStatusReader } from './ai-diagnostics';

loadEnvironment({ path: '.env.local', quiet: true });

const models = modelRouting();
const key = process.env.OPENAI_API_KEY?.trim();
const client = key && process.env.LIFE_DISABLE_AI !== '1' ? new OpenAI({ apiKey: key, maxRetries: 0, timeout: 180_000 }) : undefined;
const service = client ? createAIService(client, models) : undefined;
const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
if (Boolean(googleClientId) !== Boolean(googleClientSecret)) throw new Error('Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable Google sign-in.');
if (process.env.LIFE_REQUIRE_GOOGLE_AUTH === '1' && (!googleClientId || !googleClientSecret)) throw new Error('Google sign-in is required for this deployment. Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET before starting.');
const localOnly = process.env.LIFE_LOCAL_ONLY === '1';
const account = {
  clientId: googleClientId ?? '',
  clientSecret: googleClientSecret ?? '',
  publicUrl: process.env.LIFE_PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || 'http://127.0.0.1:4173',
  directory: process.env.LIFE_ACCOUNT_DIR || join(homedir(), '.ideal-life', 'accounts'),
  localOnly,
};
const app = createApp({
  service, models, account, localOnly, readAiStatus: createAiStatusReader(client, models),
  operationDirectory: localOnly ? undefined : process.env.LIFE_OPERATION_DIR || join(homedir(), '.ideal-life', 'operations'),
});

const staticMode = process.env.RUN_STATIC === '1';
if (staticMode) {
  const outputDirectory = join(process.cwd(), 'dist');
  if (!existsSync(join(outputDirectory, 'index.html'))) throw new Error('请先运行 pnpm run build');
  app.use(express.static(outputDirectory));
  app.get('/{*path}', (_request, response) => response.sendFile(join(outputDirectory, 'index.html')));
}

const port = Number(process.env.PORT ?? (staticMode ? 4173 : 4174));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是有效端口号。');
const host = process.env.HOST || '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Ideal Life server listening: ${host}:${port}`);
});
