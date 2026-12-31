// The WebSocket library, behind what hub.js needs of a connection. Nothing else
// imports it.
import { WebSocketServer } from 'ws';

// A client that does not read is dropped: it reconnects and loads everything again
const MAX_BUFFERED_BYTES = 1024 * 1024;

const wrap = (socket) => {
  let alive = true;
  socket.on('pong', () => { alive = true; });
  // A broken or oversized frame: ws closes the connection itself
  socket.on('error', () => {});

  return {
    onMessage: (handle) => socket.on('message', (data, isBinary) => handle(isBinary ? null : data.toString())),
    onClose: (handle) => socket.on('close', handle),
    send: (text) => {
      if (socket.readyState !== socket.OPEN) return;
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) socket.terminate();
      else socket.send(text);
    },
    close: (code, reason) => socket.close(code, reason),
    terminate: () => socket.terminate(),
    // False if the last ping was not answered
    ping: () => {
      if (!alive) return false;
      alive = false;
      if (socket.readyState === socket.OPEN) socket.ping();
      return true;
    },
  };
};

export const createTransport = ({ maxMessageBytes }) => {
  const server = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: maxMessageBytes,
    perMessageDeflate: false,
    // A client that does not answer the closing handshake is cut off
    closeTimeout: 1000,
  });
  // `accept` gets the connection of a valid handshake
  return (req, socket, head, accept) => server.handleUpgrade(req, socket, head, (ws) => accept(wrap(ws)));
};
