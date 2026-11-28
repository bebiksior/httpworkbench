import type { Log } from "shared";
import { createKeyedWaiters } from "../waiters";

type LogStreamSocket = {
  send(data: string): unknown;
  readonly readyState: number;
  getBufferedAmount?: () => number;
  close?: (code?: number, reason?: string) => unknown;
};

const listeners = new Map<string, Set<LogStreamSocket>>();
const logWaiters = createKeyedWaiters();
const maxSocketBufferedBytes = 1024 * 1024;

const closeSocket = (
  socket: LogStreamSocket,
  code: number,
  reason: string,
): void => {
  try {
    socket.close?.(code, reason);
  } catch {
    // The socket may already be closed.
  }
};

export const waitForInstanceLog = logWaiters.wait;

export const subscribeToLogStream = (
  instanceId: string,
  socket: LogStreamSocket,
) => {
  let sockets = listeners.get(instanceId);
  if (sockets === undefined) {
    sockets = new Set();
    listeners.set(instanceId, sockets);
  }
  sockets.add(socket);
};

export const unsubscribeFromLogStream = (
  instanceId: string,
  socket: LogStreamSocket,
) => {
  const sockets = listeners.get(instanceId);
  if (sockets === undefined) {
    return;
  }
  sockets.delete(socket);
  if (sockets.size === 0) {
    listeners.delete(instanceId);
  }
};

// Streams authorize once at connect, so a change that can revoke access drops
// every viewer; the owner's dashboard reconnects and is authorized again.
export const closeLogStreams = (instanceId: string) => {
  const sockets = listeners.get(instanceId);
  if (sockets === undefined) {
    return;
  }
  listeners.delete(instanceId);
  for (const socket of sockets) {
    closeSocket(socket, 1008, "Instance access changed");
  }
};

export const broadcastLog = (log: Log) => {
  logWaiters.notify(log.instanceId);

  const sockets = listeners.get(log.instanceId);
  if (sockets === undefined) {
    return;
  }
  const payload = JSON.stringify(log);
  const payloadBytes = Buffer.byteLength(payload);
  for (const socket of sockets) {
    if (socket.readyState === 1) {
      let bufferedBytes = 0;
      try {
        bufferedBytes = socket.getBufferedAmount?.() ?? 0;
      } catch {
        closeSocket(socket, 1013, "Log stream client is too slow");
        sockets.delete(socket);
        continue;
      }

      if (payloadBytes + bufferedBytes > maxSocketBufferedBytes) {
        closeSocket(socket, 1013, "Log stream client is too slow");
        sockets.delete(socket);
        continue;
      }

      try {
        socket.send(payload);
      } catch {
        closeSocket(socket, 1013, "Log stream client is too slow");
        sockets.delete(socket);
      }
      continue;
    }
    sockets.delete(socket);
  }
  if (sockets.size === 0) {
    listeners.delete(log.instanceId);
  }
};
