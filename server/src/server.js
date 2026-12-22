// Thin Socket.IO layer: validates input at the boundary, runs the session store, maps errors and broadcasts.
import { createServer as createHttpServer } from "node:http";
import { Server } from "socket.io";
import { ClientEvents, ErrorCodes, PROTOCOL_VERSION, ServerEvents, SessionEndReasons } from "./protocol.js";
import { SessionError, SessionStore } from "./sessions.js";

// Unknown or malformed codes one connection may try: more guesses need new connections, which a proxy can rate-limit.
export const MAX_FAILED_JOINS = 10;
const GUESS_ERRORS = [ErrorCodes.SESSION_NOT_FOUND, ErrorCodes.INVALID_CODE];

const isPlainObject = (value) =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

// The context and the stack only: never names, tokens, codes or addresses.
const logUnexpected = (context, error) => console.error(`Unexpected error in ${context}:`, error);

// Socket.IO and timers run these callbacks outside any try: a throw would crash the process and lose every session.
function safely(context, callback) {
  try {
    callback();
  } catch (error) {
    logUnexpected(context, error);
  }
}

// Every client event is (payload, ack). The handler's result is merged into the { ok: true } ack.
function respond(event, handler, args) {
  const ack = args.at(-1);
  if (typeof ack !== "function") return; // nobody to answer
  const payload = args.length === 2 ? args[0] : undefined; // a missing payload (the ack came first) is invalid
  if (!isPlainObject(payload)) {
    ack({ ok: false, error: ErrorCodes.INVALID_PAYLOAD });
    return;
  }
  try {
    ack({ ok: true, ...handler(payload) });
  } catch (error) {
    const known = error instanceof SessionError;
    if (!known) logUnexpected(event, error);
    ack({ ok: false, error: known ? error.code : ErrorCodes.INTERNAL_ERROR });
  }
}

export function createServer({ port, hostGracePeriodMs } = {}) {
  const httpServer = createHttpServer((request, response) => {
    // split, not new URL(): a malformed request target must not throw here. Node sends no body for HEAD.
    if ((request.method === "GET" || request.method === "HEAD") && request.url.split("?", 1)[0] === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ status: "ok" }));
    } else {
      response.writeHead(404).end();
    }
  });
  const io = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 10_000,
    // A dead phone or server shows as offline within about 20 s instead of 45 s.
    pingInterval: 10_000,
    pingTimeout: 10_000,
  });
  // One socket per connection: leaving the namespace and connecting again on the same WebSocket would take another
  // seat or reset the failed-join budget without a new request that a proxy can count.
  const usedConnections = new WeakSet();
  io.use((socket, next) => {
    if (usedConnections.has(socket.conn)) return next(new Error("One socket per connection"));
    usedConnections.add(socket.conn);
    if (socket.handshake.auth.version !== PROTOCOL_VERSION) return next(new Error(ErrorCodes.VERSION_MISMATCH));
    next();
  });
  const store = new SessionStore({
    hostGracePeriodMs,
    onExpired: (code) => safely("session expiry", () => endSession(code, SessionEndReasons.EXPIRED)),
  });

  function broadcast(code) {
    io.to(code).emit(ServerEvents.SESSION_STATE, store.view(code));
  }

  function endSession(code, reason) {
    io.to(code).emit(ServerEvents.SESSION_ENDED, { reason });
    io.in(code).socketsLeave(code);
    console.log(`Session ended: ${reason} (${store.size} active)`);
  }

  // Ends the session for one socket only.
  function endSeat(socketId, code, reason) {
    io.to(socketId).emit(ServerEvents.SESSION_ENDED, { reason });
    io.in(socketId).socketsLeave(code);
  }

  // The others get the new state; the caller gets the same view in its ack or session:resumed.
  function enter(socket, joinAck) {
    const { code } = joinAck.session;
    socket.join(code);
    socket.to(code).emit(ServerEvents.SESSION_STATE, joinAck.session);
    return joinAck;
  }

  // Runs inside the handshake, so the seat is bound before any event the client buffered while offline.
  function resume(socket) {
    const { code, token } = socket.handshake.auth;
    if (!code && !token) return; // no seat to resume
    const resumed = store.resume(socket.id, { code, token });
    if (!resumed) {
      socket.emit(ServerEvents.SESSION_ENDED, { reason: SessionEndReasons.NOT_FOUND });
      return;
    }
    const { joinAck, replacedSocketId } = resumed;
    if (replacedSocketId !== null) {
      endSeat(replacedSocketId, joinAck.session.code, SessionEndReasons.REPLACED);
    }
    socket.emit(ServerEvents.SESSION_RESUMED, enter(socket, joinAck));
  }

  io.on("connection", (socket) => {
    safely("connection", () => resume(socket));
    let failedJoins = 0;
    const on = (event, handler) =>
      socket.on(event, (...args) => {
        respond(event, handler, args);
        // Here the ack is sent and no event queued behind this one has run yet (a setImmediate would let them run).
        if (failedJoins >= MAX_FAILED_JOINS) socket.disconnect(true);
      });

    on(ClientEvents.CREATE_SESSION, (payload) => {
      const isNew = store.seatOf(socket.id) === null;
      const joinAck = enter(socket, store.create(socket.id, payload));
      if (isNew) console.log(`Session created (${store.size} active)`);
      return joinAck;
    });
    on(ClientEvents.JOIN_SESSION, (payload) => {
      try {
        return enter(socket, store.join(socket.id, payload));
      } catch (error) {
        // A seated player's join never looks a code up, so it guesses nothing and must not cost the seat.
        if (GUESS_ERRORS.includes(error.code) && store.seatOf(socket.id) === null) failedJoins += 1;
        throw error;
      }
    });
    on(ClientEvents.LEAVE_SESSION, () => {
      const { code, ended } = store.leave(socket.id);
      if (ended) {
        endSession(code, SessionEndReasons.HOST_ENDED);
      } else {
        socket.leave(code);
        broadcast(code);
      }
    });
    on(ClientEvents.OPEN_ROUND, () => broadcast(store.open(socket.id)));
    on(ClientEvents.CLOSE_ROUND, () => broadcast(store.close(socket.id)));
    on(ClientEvents.JUDGE_ROUND, (payload) => broadcast(store.judge(socket.id, payload)));
    on(ClientEvents.ADJUST_SCORE, (payload) => broadcast(store.adjustScore(socket.id, payload)));
    on(ClientEvents.REMOVE_PLAYER, (payload) => {
      const { code, removedSocketId } = store.remove(socket.id, payload);
      if (removedSocketId !== null) endSeat(removedSocketId, code, SessionEndReasons.REMOVED);
      broadcast(code);
    });
    on(ClientEvents.RESTART_SESSION, () => broadcast(store.restart(socket.id)));
    on(ClientEvents.BUZZ, () => broadcast(store.buzz(socket.id)));

    socket.on("disconnect", () =>
      safely("disconnect", () => {
        const code = store.disconnect(socket.id);
        if (code !== null) broadcast(code);
      }),
    );
  });

  return {
    httpServer,
    io,
    // Resolves with the bound port (useful with port 0).
    listen: () =>
      new Promise((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(port, () => {
          httpServer.off("error", reject);
          resolve(httpServer.address().port);
        });
      }),
    close: () => new Promise((resolve, reject) => io.close((error) => (error ? reject(error) : resolve()))),
  };
}
