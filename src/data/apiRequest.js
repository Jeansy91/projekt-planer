// Transport of the data API of the app server (/api/v1). Never throws: the
// answer is `{ data, error }`, with `error.code` and `error.message`.
import { supabase, supabaseUrl } from './supabase';

const base = () => `${supabaseUrl.replace(/\/+$/, '')}/api/v1`;

// A read that did not get through is tried again, a write is left to its caller
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const RETRY_STATUS = [503, 520];
// The server refused the request at one of its limits before doing anything, so
// a write is safe to send again. Together longer than it lets another body take.
const BUSY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000, 32000];
const BUSY_CODES = ['busy', 'server_busy'];

const isBusy = async (response) => {
  if (response.status !== 429 && response.status !== 503) return false;
  try {
    return BUSY_CODES.includes(JSON.parse(await response.clone().text()).code);
  } catch {
    return false;
  }
};

const send = async (url, init) => {
  const delays = init.method === 'GET' ? RETRY_DELAYS_MS : [];
  let failures = 0;
  let refusals = 0;
  for (;;) {
    let delay = delays[failures];
    try {
      const response = await fetch(url, init);
      if (await isBusy(response)) {
        delay = BUSY_DELAYS_MS[refusals];
        refusals += 1;
      } else {
        failures += 1;
        if (!RETRY_STATUS.includes(response.status)) return response;
      }
      if (delay === undefined) return response;
    } catch (error) {
      failures += 1;
      if (delay === undefined || error.name === 'AbortError') throw error;
    }
    await new Promise((resolve) => { setTimeout(resolve, delay); });
  }
};

const errorOf = (status, text) => {
  try {
    const { code = '', message } = JSON.parse(text);
    if (message) return { code, message, status };
  } catch {
    // A proxy in front answers with a page of its own
  }
  return { code: '', message: `HTTP ${status}`, status };
};

export const apiRequest = async (method, path, body) => {
  try {
    // Refreshes an expired session first
    const { data: { session } } = await supabase.auth.getSession();
    const headers = {};
    if (session?.access_token) headers.authorization = `Bearer ${session.access_token}`;
    const init = { method, headers };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await send(`${base()}${path}`, init);
    const text = await response.text();
    if (!response.ok) return { data: null, error: errorOf(response.status, text) };
    return { data: text ? JSON.parse(text) : null, error: null };
  } catch (error) {
    return { data: null, error: { code: '', message: `${error.name}: ${error.message}` } };
  }
};
