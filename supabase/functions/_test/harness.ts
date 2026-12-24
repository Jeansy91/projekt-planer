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

const CORS = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-origin': '*',
};

// Everything a caller can see of a response, with the body as raw text
export const seen = async (res: Response) => ({
  status: res.status,
  headers: Object.fromEntries(res.headers),
  body: await res.text(),
});
export const reply = (status: number, body: unknown) => ({
  status,
  headers: { ...CORS, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
export const preflight = { status: 200, headers: { ...CORS, 'content-type': 'text/plain;charset=UTF-8' }, body: 'ok' };

// The message the runtime's own JSON parser gives for this body
export const parseError = (body: string): Promise<string> =>
  new Response(body).json().then(() => '', (err) => err.message);
