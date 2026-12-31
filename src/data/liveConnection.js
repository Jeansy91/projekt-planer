// The WebSocket of the live updates of one project (server/live/). It keeps
// itself connected: it reconnects with a growing, random delay, notices a dead
// connection by pings without an answer and hands the server each new token.
const PING_MS = 25_000;
const PONG_MS = 10_000;
// A probe on the user's return should not take as long
const PROBE_MS = 5000;
const CONNECT_MS = 15_000;
const MAX_DELAY_MS = 30_000;
// A connection that held this long starts the delays over
const STABLE_MS = 10_000;

const STOPPING = 1001;
const UNAUTHORIZED = 4001;
// No access or no project: trying again by itself would change nothing
const DENIED = [4003, 4004];

export const liveUrl = (baseUrl) => `${baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws')}/api/v1/live`;

export const createLiveConnection = ({
  url, projectId, getToken, refreshToken, onReady, onChange, onResync, onPresence, onDown,
}) => {
  let socket = null;
  // 'connecting' | 'ready' | 'waiting' | 'denied' | 'closed'
  let state = 'connecting';
  let attempt = 0;
  let failures = 0;
  let readyAt = 0;
  let sentToken = null;
  const timers = { retry: null, connect: null, ping: null, pong: null };

  const clearTimers = () => {
    Object.values(timers).forEach(clearTimeout);
    timers.retry = timers.connect = timers.ping = timers.pong = null;
  };

  // Handlers first: a dead connection can take long to report its close
  const discard = () => {
    attempt += 1;
    clearTimers();
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close(1000);
    socket = null;
  };

  const send = (message) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify(message));
  };

  const sendToken = (token) => {
    if (state !== 'ready' || !token || token === sentToken) return;
    sentToken = token;
    send({ type: 'token', token });
  };

  const lost = (code) => {
    if (readyAt && Date.now() - readyAt >= STABLE_MS) failures = 0;
    readyAt = 0;
    discard();
    state = DENIED.includes(code) ? 'denied' : 'waiting';
    onDown?.();
    if (state === 'denied') return;
    // After a restart of the server not everyone at the same moment
    const delay = code === STOPPING
      ? 1000 + Math.random() * 4000
      : Math.min(MAX_DELAY_MS, 1000 * 2 ** failures) * (0.5 + Math.random() / 2);
    failures += 1;
    const next = () => { timers.retry = setTimeout(connect, delay); };
    if (code !== UNAUTHORIZED) next();
    else {
      const current = attempt;
      Promise.resolve(refreshToken?.()).catch(() => {}).then(() => {
        if (current === attempt) next();
      });
    }
  };

  const awaitAnswer = (ms) => {
    send({ type: 'ping' });
    timers.pong ??= setTimeout(() => lost(), ms);
  };

  const beat = () => {
    timers.ping = setTimeout(async () => {
      beat();
      const current = attempt;
      // Renews a token that is about to expire, also in a background tab
      const token = await getToken().catch(() => null);
      if (current !== attempt) return;
      sendToken(token);
      awaitAnswer(PONG_MS);
    }, PING_MS);
  };

  const receive = (data) => {
    clearTimeout(timers.pong);
    timers.pong = null;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.type === 'ready') {
      clearTimeout(timers.connect);
      state = 'ready';
      readyAt = Date.now();
      beat();
      onReady?.();
    } else if (message.type === 'change') onChange?.(message);
    else if (message.type === 'resync') onResync?.();
    else if (message.type === 'presence') onPresence?.(message.users);
  };

  async function connect() {
    discard();
    state = 'connecting';
    const current = attempt;
    timers.connect = setTimeout(() => lost(), CONNECT_MS);
    const token = await getToken().catch(() => null);
    if (current !== attempt) return;
    if (!token) {
      lost();
      return;
    }
    try {
      socket = new WebSocket(url);
    } catch (error) {
      console.warn('[Live] Cannot connect:', error.message);
      lost();
      return;
    }
    socket.onopen = () => {
      sentToken = token;
      send({ type: 'auth', token, projectId });
    };
    socket.onmessage = (event) => receive(event.data);
    socket.onclose = (event) => lost(event.code);
  }

  connect();

  return {
    get state() { return state; },
    send,
    sendToken,
    /** Whether a connection that looks open still answers. */
    probe: () => {
      if (state === 'ready') awaitAnswer(PROBE_MS);
    },
    /** Connects now instead of waiting. */
    reconnect: () => {
      if (state !== 'waiting' && state !== 'denied') return;
      failures = 0;
      connect();
    },
    close: () => {
      discard();
      state = 'closed';
    },
  };
};
