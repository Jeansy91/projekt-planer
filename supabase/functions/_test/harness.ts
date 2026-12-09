import { vi } from 'vitest';

export const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwt = (aal: string) => `${b64({ alg: 'none' })}.${b64({ aal })}.sig`;

export const ME = '11111111-1111-4111-8111-111111111111';
export const VICTIM = '22222222-2222-4222-8222-222222222222';
export const FACTOR = '33333333-3333-4333-8333-333333333333';
export const PROJECT = '44444444-4444-4444-8444-444444444444';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Loads a function's index.ts with Deno globals stubbed; returns the registered handler.
export async function loadHandler(path: string, env: Record<string, string>) {
  vi.resetModules();
  let handler: (req: Request) => Promise<Response>;
  (globalThis as any).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: any) => { handler = h; },
  };
  await import(/* @vite-ignore */ path);
  return (req: Request) => handler(req);
}
