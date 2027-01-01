// Cookies are sent by the browser also when another site asks for it, so every
// request that changes something, and the WebSocket, has to come from the app.

const hostOf = (protocol, host) => {
  try {
    return new URL(`${protocol}//${host}`).host;
  } catch {
    return null;
  }
};

/**
 * The own origin is that of PROJEKT_PLANER_URL (`appUrl`). The address the
 * request itself was sent to counts as well, so that the app also works under a
 * second name of the server. A proxy that rewrites the Host header leaves only
 * the first. With an https address plain http is refused under every name: the
 * browser would drop the Secure cookie, and signing in would fail without a word.
 */
export const createOriginCheck = (appUrl) => {
  const configured = new URL(appUrl).origin;
  const protocols = configured.startsWith('https:') ? ['https:'] : ['http:', 'https:'];

  const sameOrigin = (origin, host) => {
    if (origin === configured) return true;
    let url;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    return protocols.includes(url.protocol) && url.origin === origin
      && Boolean(host) && url.host === hostOf(url.protocol, host);
  };

  return {
    configured,
    /** `headers` is read by name, in lower case. */
    allows: ({ origin, host, fetchSite }) => (origin ? sameOrigin(origin, host) : fetchSite === 'same-origin'),
    refusal: () => `This address is not the one the server is set up for. Open the app at ${configured} (PROJEKT_PLANER_URL).`,
  };
};
