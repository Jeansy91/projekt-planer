// The account functions of the app server (/functions/v1). Never throws:
// `errorCode` is what the function refused with, or null.
import { refreshSession } from './authClient';

export const invokeFunction = async (name, body) => {
  try {
    const response = await fetch(`/functions/v1/${name}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
    });
    const data = await response.json().catch(() => null);
    // The session ended elsewhere
    if (response.status === 401) refreshSession();
    const errorCode = data?.error || (response.ok ? null : `HTTP ${response.status}`);
    return { data: response.ok ? data : null, errorCode };
  } catch (error) {
    return { data: null, errorCode: error.message };
  }
};
