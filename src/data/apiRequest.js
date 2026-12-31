// Transport of the data API of the app server (/api/v1). Never throws: the
// answer is `{ data, error }`, with `error.code` and `error.message`.
import { supabase, supabaseUrl } from './supabase';

const base = () => `${supabaseUrl.replace(/\/+$/, '')}/api/v1`;

// A read that did not get through is tried again, a write is left to its caller
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const RETRY_STATUS = [503, 520];

const send = async (url, init) => {
  const delays = init.method === 'GET' ? RETRY_DELAYS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    const last = attempt >= delays.length;
    try {
      const response = await fetch(url, init);
      if (last || !RETRY_STATUS.includes(response.status)) return response;
    } catch (error) {
      if (last || error.name === 'AbortError') throw error;
    }
    await new Promise((resolve) => { setTimeout(resolve, delays[attempt]); });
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
