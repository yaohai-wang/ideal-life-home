// Importable Cloudflare types avoid polluting the React/DOM compilation globals.
declare module 'cloudflare:workers' {
  import { CloudflareWorkersModule } from '@cloudflare/workers-types';
  export import DurableObject = CloudflareWorkersModule.DurableObject;
}
declare module 'cloudflare:node' {
  import type { ExecutionContext } from '@cloudflare/workers-types';
  export function handleAsNodeRequest(port: number, request: Request, env?: unknown, ctx?: ExecutionContext): Promise<Response>;
}
