// Live updates and presence: one WebSocket per open project (docs/api.md,
// "Live updates"). Nothing is sent before the session of the cookie is checked
// and the project is visible under the row level security policies. A session
// that ends closes its connections.
import { logError } from '../log.js';
import { readChanges, readSelf } from './reads.js';
import { createTransport } from './transport.js';

export const LIMITS = {
  messageBytes: 20 * 1024,
  connections: 1000,
  connectionsPerUser: 20,
  // Not yet signed in to a project
  unauthenticated: 100,
  authMs: 5000,
  pingMs: 30_000,
  messagesPer10s: 100,
  profileMs: 2000,
  // Changed rows at once: above this the clients load the project again
  batchRows: 100,
  batchMs: 20,
  // Before a large batch is answered, the changes should have stopped coming
  quietMs: 300,
  quietMaxMs: 3000,
  // Reads of the hub at once, so that requests keep connections of the pool
  reads: 4,
  // How often the sessions behind the connections are checked
  sessionMs: 60_000,
  // Rows per connection whose last version is remembered
  versions: 5000,
};

export const CLOSE = {
  going: [1001, 'Server is stopping'],
  policy: [1008, 'Invalid message'],
  failed: [1011, 'Could not read'],
  busy: [1013, 'Too many connections'],
  unauthorized: [4001, 'Not signed in, or the session has ended'],
  forbidden: [4003, 'No access to this project'],
  deleted: [4004, 'Project deleted'],
  timeout: [4008, 'No project in time'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = ['INSERT', 'UPDATE', 'DELETE'];
const TABLES = ['projects', 'teams', 'lanes', 'tasks', 'project_members'];

const limiter = (size) => {
  let running = 0;
  const waiting = [];
  return async (work) => {
    if (running >= size) await new Promise((resolve) => { waiting.push(resolve); });
    else running += 1;
    try {
      return await work();
    } finally {
      // The place passes to the next one without becoming free
      if (waiting.length) waiting.shift()();
      else running -= 1;
    }
  };
};

export const createHub = ({ database, login, limits = LIMITS }) => {
  const upgrade = createTransport({ maxMessageBytes: limits.messageBytes });
  const limited = limiter(limits.reads);
  const connections = new Set();
  // Project id -> {members, pending, timer, flushing, firstAt, lastAt, presenceTimer}
  const rooms = new Map();
  const ofUser = new Map();
  let unauthenticated = 0;
  let stopped = false;

  const log = (error) => logError('[live]', error);
  const send = (conn, message) => conn.socket.send(JSON.stringify(message));

  // ─── Presence ───────────────────────────────────────────────────────

  const sendPresence = (room) => {
    room.presenceTimer ??= setTimeout(() => {
      room.presenceTimer = null;
      // Not those still being checked. One entry per user, whatever the number of tabs.
      const ready = [...room.members].filter((conn) => !conn.joining);
      const users = new Map(ready.map((conn) => [conn.self.userId, conn.self]));
      const message = JSON.stringify({ type: 'presence', users: [...users.values()] });
      for (const conn of ready) conn.socket.send(message);
    }, 20);
  };

  // ─── Connections ────────────────────────────────────────────────────

  // Takes the connection out at once: nothing is sent to it any more
  const leave = (conn) => {
    if (!connections.delete(conn)) return;
    clearTimeout(conn.authTimer);
    if (!conn.userId) unauthenticated -= 1;
    else {
      const rest = ofUser.get(conn.userId) - 1;
      if (rest) ofUser.set(conn.userId, rest);
      else ofUser.delete(conn.userId);
    }
    const room = rooms.get(conn.projectId);
    if (!room?.members.delete(conn)) return;
    if (room.members.size) sendPresence(room);
    else {
      clearTimeout(room.timer);
      clearTimeout(room.presenceTimer);
      rooms.delete(conn.projectId);
    }
  };

  const close = (conn, [code, reason]) => {
    leave(conn);
    conn.socket.close(code, reason);
  };

  const selfOf = async (claims) => {
    const profile = await limited(() => readSelf(database, claims));
    return {
      userId: claims.sub,
      displayName: profile.display_name || claims.email?.split('@')[0] || '?',
      email: claims.email ?? '',
      avatarUrl: profile.avatar_url || null,
    };
  };

  const join = async (conn, { projectId }) => {
    if (conn.authenticating) return close(conn, CLOSE.policy);
    conn.authenticating = true;
    const session = await conn.session;
    // Closed while the session was read
    if (!connections.has(conn)) return undefined;
    if (!session) return close(conn, CLOSE.unauthorized);
    const { claims } = session;
    if (typeof projectId !== 'string' || !UUID.test(projectId)) return close(conn, CLOSE.policy);
    const count = ofUser.get(claims.sub) ?? 0;
    if (count >= limits.connectionsPerUser) return close(conn, CLOSE.busy);

    clearTimeout(conn.authTimer);
    unauthenticated -= 1;
    conn.userId = claims.sub;
    conn.sessionId = session.sessionId;
    conn.claims = claims;
    conn.projectId = projectId.toLowerCase();
    ofUser.set(conn.userId, count + 1);

    // In the room before the check: a removal of the member meanwhile is noticed
    const room = rooms.get(conn.projectId) ?? { members: new Set(), pending: new Map() };
    rooms.set(conn.projectId, room);
    room.members.add(conn);
    conn.joining = true;
    // A batch being read does not know this connection. What still waits for
    // the next one will reach it.
    conn.missed = Boolean(room.flushing);

    const visible = await limited(() => readChanges(database, claims, conn.projectId));
    if (!visible) return close(conn, CLOSE.forbidden);
    const self = await selfOf(claims);
    if (!connections.has(conn)) return undefined;
    conn.self = self;
    conn.joining = false;
    send(conn, { type: 'ready' });
    // Changes since the check were not sent to this connection
    if (conn.missed) send(conn, { type: 'resync' });
    sendPresence(room);
    return undefined;
  };

  const refreshProfile = async (conn) => {
    if (conn.joining || Date.now() < conn.profileAfter) return;
    conn.profileAfter = Date.now() + limits.profileMs;
    conn.self = await selfOf(conn.claims);
    const room = rooms.get(conn.projectId);
    if (room?.members.has(conn)) sendPresence(room);
  };

  const receive = async (conn, text) => {
    const now = Date.now();
    if (now - conn.windowStart > 10_000) Object.assign(conn, { windowStart: now, received: 0 });
    conn.received += 1;
    let message = null;
    try {
      message = JSON.parse(text);
    } catch { /* refused below */ }
    if (conn.received > limits.messagesPer10s || !message || typeof message !== 'object') return close(conn, CLOSE.policy);

    if (message.type === 'ping') return send(conn, { type: 'pong' });
    if (!conn.userId) return message.type === 'auth' ? join(conn, message) : close(conn, CLOSE.policy);
    if (message.type === 'profile') return refreshProfile(conn);
    return close(conn, CLOSE.policy);
  };

  // The longest waiting one without a token; the set keeps the order of arrival
  const oldestUnauthenticated = () => {
    for (const conn of connections) if (!conn.userId) return conn;
    return null;
  };

  // Makes room by dropping silent connections, so that they cannot shut out a
  // client that sends its token at once
  const evict = () => {
    while (unauthenticated > 0
      && (unauthenticated >= limits.unauthenticated || connections.size >= limits.connections)) {
      const conn = oldestUnauthenticated();
      leave(conn);
      conn.socket.terminate();
    }
  };

  const accept = (socket, session) => {
    evict();
    const conn = {
      socket, session, userId: null, versions: new Map(), windowStart: Date.now(), received: 0, profileAfter: 0,
    };
    connections.add(conn);
    unauthenticated += 1;
    conn.authTimer = setTimeout(() => close(conn, CLOSE.timeout), limits.authMs);
    socket.onClose(() => leave(conn));
    socket.onMessage((text) => {
      // Messages still on their way after a close
      if (!connections.has(conn)) return;
      receive(conn, text).catch((error) => {
        log(error);
        close(conn, CLOSE.failed);
      });
    });
  };

  // ─── Changes ────────────────────────────────────────────────────────

  // Closes the connections of users who no longer see the project
  const checkAccess = async (projectId, userId) => {
    const members = [...(rooms.get(projectId)?.members ?? [])].filter((c) => c.userId === userId);
    if (!members.length) return;
    const { claims } = members[0];
    try {
      if (!await limited(() => readChanges(database, claims, projectId))) members.forEach((c) => close(c, CLOSE.forbidden));
    } catch (error) {
      log(error);
      members.forEach((c) => close(c, CLOSE.failed));
    }
  };

  const resyncAll = (conns) => {
    for (const conn of conns) {
      conn.versions.clear();
      if (conn.joining) conn.missed = true;
      else send(conn, { type: 'resync' });
    }
  };

  // What one connection has not got yet of the rows its user can see
  const deliver = (conn, changes, found) => {
    for (const { table, event, id } of changes) {
      const key = `${table}:${id}`;
      if (event === 'DELETE') {
        conn.versions.delete(key);
        send(conn, { type: 'change', table, event, id });
        continue;
      }
      // Gone or moved meanwhile: the event of that follows
      const row = found.get(key);
      if (!row || conn.versions.get(key) === row.version) continue;
      if (conn.versions.size >= limits.versions) conn.versions.clear();
      conn.versions.set(key, row.version);
      conn.socket.send(`{"type":"change","table":"${table}","event":"${event}","row":${row.row}}`);
    }
  };

  // One batch of a room, without `changes` if there were too many to send one by
  // one. The reads are shared by the connections of a user.
  const sendBatch = async (projectId, room, changes) => {
    const large = !changes;
    const users = Map.groupBy(room.members, (conn) => conn.userId);
    await Promise.all([...users.values()].map(async (conns) => {
      // Those still joining check their access themselves
      const present = () => conns.filter((conn) => room.members.has(conn));
      try {
        const found = await limited(() => readChanges(database, conns[0].claims, projectId, large ? [] : changes));
        if (!found) present().forEach((conn) => close(conn, CLOSE.forbidden));
        else if (large) resyncAll(present());
        else {
          for (const conn of present()) {
            if (conn.joining) conn.missed = true;
            else deliver(conn, changes, found);
          }
        }
      } catch (error) {
        log(error);
        present().forEach((conn) => close(conn, CLOSE.failed));
      }
    }));
  };

  const schedule = (projectId, room, delay) => {
    room.timer ??= setTimeout(async () => {
      room.timer = null;
      const now = Date.now();
      // A large change is still arriving: wait, so that everybody loads only once
      if (room.large && now - room.lastAt < limits.quietMs && now - room.firstAt < limits.quietMaxMs) {
        schedule(projectId, room, limits.quietMs / 3);
        return;
      }
      const changes = room.large ? null : [...room.pending.values()];
      room.large = false;
      room.pending.clear();
      // One batch at a time, so that no older row follows a newer one
      room.flushing = true;
      await sendBatch(projectId, room, changes).catch(log);
      room.flushing = false;
      if ((room.pending.size || room.large) && rooms.get(projectId) === room) schedule(projectId, room, limits.batchMs);
    }, delay);
  };

  // Once there are too many rows, only that is remembered
  const collect = (room, { table, event, id }) => {
    const key = `${table}:${id}`;
    const earlier = room.pending.get(key);
    // Rows are sent in the order of their events. A row changed again keeps its
    // place, so that a new Team stays ahead of its Tasks; a delete moves to the end.
    if (event === 'DELETE') room.pending.delete(key);
    const merged = earlier?.event === 'INSERT' && event === 'UPDATE' ? 'INSERT' : event;
    room.pending.set(key, { table, event: merged, id });
    if (room.pending.size > limits.batchRows) {
      room.large = true;
      room.pending.clear();
    }
  };

  const queue = (projectId, room, change) => {
    room.lastAt = Date.now();
    if (!room.pending.size && !room.large) room.firstAt = room.lastAt;
    if (!room.large) collect(room, change);
    if (!room.flushing) schedule(projectId, room, limits.batchMs);
  };

  const onNotification = (payload) => {
    let change;
    try {
      const { t: table, o: event, p: projectId, i: id, u: userId } = JSON.parse(payload);
      change = { table, event, projectId, id, userId };
    } catch {
      return;
    }
    const { table, event, projectId, id, userId } = change;
    const room = rooms.get(projectId);
    if (!room || !TABLES.includes(table) || !EVENTS.includes(event)) return;

    if (table === 'project_members') {
      // A new role needs nothing: the policies apply to the next read
      if (event !== 'INSERT' && UUID.test(userId)) checkAccess(projectId, userId);
      return;
    }
    if (table === 'projects') {
      if (event === 'DELETE') {
        // One still being checked may have no right to know that it existed
        [...room.members].forEach((conn) => close(conn, conn.joining ? CLOSE.forbidden : CLOSE.deleted));
        return;
      }
      // A new owner: the former one may have lost access
      for (const user of new Set([...room.members].map((conn) => conn.userId))) checkAccess(projectId, user);
    }
    if (UUID.test(id)) queue(projectId, room, { table, event, id });
  };

  // Notifications may have been missed
  const onListening = () => {
    for (const [projectId, room] of rooms) {
      for (const user of new Set([...room.members].map((conn) => conn.userId))) checkAccess(projectId, user);
      resyncAll(room.members);
    }
  };

  // ─── Sessions ───────────────────────────────────────────────────────

  // Closes the connections whose session has ended, of one user or of all
  const checkSessions = async (userId) => {
    const signedIn = [...connections].filter((conn) => conn.sessionId && (!userId || conn.userId === userId));
    if (!signedIn.length) return;
    const alive = await login.alive([...new Set(signedIn.map((conn) => conn.sessionId))]);
    signedIn.filter((conn) => !alive.has(conn.sessionId)).forEach((conn) => close(conn, CLOSE.unauthorized));
    // In case the event of a removal was missed
    if (!userId) for (const conn of signedIn) if (connections.has(conn)) await checkAccess(conn.projectId, conn.userId);
  };
  const stopListening = login.onRevoke((userId) => { checkSessions(userId).catch(log); });
  // Also for sessions that expired, or were removed in the database by hand
  const sessionChecks = setInterval(() => { checkSessions().catch(log); }, limits.sessionMs);
  sessionChecks.unref();

  // ─── Server ─────────────────────────────────────────────────────────

  const heartbeat = setInterval(() => {
    for (const conn of connections) {
      if (!conn.socket.ping()) {
        leave(conn);
        conn.socket.terminate();
      }
    }
  }, limits.pingMs);
  heartbeat.unref();

  return {
    /** Returns false if the server takes no further connection. */
    handleUpgrade: (req, socket, head) => {
      // Full of signed-in users: only then there is nothing to drop
      if (stopped || (connections.size >= limits.connections && !unauthenticated)) return false;
      // Read once, from the cookie the browser sent with the upgrade
      const session = login.sessionOf(req.headers.cookie).catch((error) => {
        log(error);
        return null;
      });
      upgrade(req, socket, head, (ws) => accept(ws, session));
      return true;
    },
    onNotification,
    onListening,
    size: () => connections.size,
    /** Changed rows of a project waiting to be read. */
    queued: (projectId) => rooms.get(projectId)?.pending.size ?? 0,
    stop: () => {
      stopped = true;
      clearInterval(heartbeat);
      clearInterval(sessionChecks);
      stopListening();
      [...connections].forEach((conn) => close(conn, CLOSE.going));
    },
  };
};
