import { type Log, LogSchema } from "shared";
import { apiPaths } from "@/api/paths";

const STREAM_OPEN_TIMEOUT_MS = 10_000;
const STREAM_HEARTBEAT_INTERVAL_MS = 10_000;
const STREAM_HEARTBEAT_TIMEOUT_MS = 25_000;

type LogSocketHandlers = {
  getProtocols?: () => string[] | undefined;
  onOpen: () => Promise<void>;
  onLog: (log: Log) => void;
};

export const parseStreamLog = (data: unknown): Log | undefined => {
  if (typeof data !== "string" || data === "pong") {
    return undefined;
  }
  try {
    const parsed = LogSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

export const createLogSocket = ({
  getProtocols,
  onOpen,
  onLog,
}: LogSocketHandlers) => {
  let instanceId = "";
  let connection: WebSocket | undefined;
  let reconnectTimeout: ReturnType<typeof setTimeout> | undefined;
  let openTimeout: ReturnType<typeof setTimeout> | undefined;
  let healthInterval: ReturnType<typeof setInterval> | undefined;
  let reconnectAttempt = 0;
  let generation = 0;
  let lastHeartbeatAt = 0;
  let lastPingSentAt: number | undefined;
  let disposed = false;

  const isStale = (id: string, expectedGeneration: number, ws?: WebSocket) =>
    generation !== expectedGeneration ||
    instanceId !== id ||
    (ws !== undefined && connection !== ws);

  const clearReconnect = () => {
    if (reconnectTimeout !== undefined) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = undefined;
    }
  };

  const clearOpenTimeout = () => {
    if (openTimeout !== undefined) {
      clearTimeout(openTimeout);
      openTimeout = undefined;
    }
  };

  const closeConnection = () => {
    clearReconnect();
    clearOpenTimeout();
    if (connection !== undefined) {
      connection.onopen = null;
      connection.onmessage = null;
      connection.onerror = null;
      connection.onclose = null;
      connection.close();
      connection = undefined;
    }
    lastPingSentAt = undefined;
  };

  const sendHeartbeat = (
    ws: WebSocket,
    id: string,
    expectedGeneration: number,
  ) => {
    if (
      isStale(id, expectedGeneration, ws) ||
      ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    lastPingSentAt = Date.now();
    ws.send("ping");
  };

  const openStream = (id: string) => {
    clearReconnect();
    clearOpenTimeout();
    const expectedGeneration = generation;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}${apiPaths.instanceStream(id)}`;
    const protocols = getProtocols?.();
    const ws =
      protocols === undefined
        ? new WebSocket(url)
        : new WebSocket(url, protocols);
    connection = ws;
    lastHeartbeatAt = Date.now();
    lastPingSentAt = undefined;

    const reconnect = () => {
      if (isStale(id, expectedGeneration, ws)) {
        return;
      }
      closeConnection();
      openStream(id);
    };

    openTimeout = setTimeout(() => {
      openTimeout = undefined;
      if (
        !isStale(id, expectedGeneration, ws) &&
        ws.readyState === WebSocket.CONNECTING
      ) {
        reconnect();
      }
    }, STREAM_OPEN_TIMEOUT_MS);

    ws.onopen = () => {
      if (isStale(id, expectedGeneration, ws)) {
        ws.close();
        return;
      }
      clearOpenTimeout();
      reconnectAttempt = 0;
      lastHeartbeatAt = Date.now();
      sendHeartbeat(ws, id, expectedGeneration);
      onOpen().catch(() => undefined);
    };
    ws.onmessage = (message) => {
      if (isStale(id, expectedGeneration, ws)) {
        ws.close();
        return;
      }
      lastHeartbeatAt = Date.now();
      lastPingSentAt = undefined;
      const log = parseStreamLog(message.data);
      if (log !== undefined) {
        onLog(log);
      }
    };
    ws.onerror = () => {
      if (!isStale(id, expectedGeneration, ws)) {
        ws.close();
      }
    };
    ws.onclose = () => {
      if (isStale(id, expectedGeneration, ws)) {
        return;
      }
      clearOpenTimeout();
      connection = undefined;
      lastPingSentAt = undefined;
      if (reconnectTimeout !== undefined || id === "") {
        return;
      }
      const delay = Math.min(10_000, 250 * 2 ** Math.min(reconnectAttempt, 6));
      reconnectAttempt += 1;
      reconnectTimeout = setTimeout(
        () => {
          reconnectTimeout = undefined;
          if (!isStale(id, expectedGeneration)) {
            openStream(id);
          }
        },
        Math.round(delay * (0.8 + Math.random() * 0.4)),
      );
    };
  };

  const checkHealth = () => {
    const id = instanceId;
    if (id === "" || reconnectTimeout !== undefined) return;
    if (connection === undefined) {
      openStream(id);
      return;
    }
    if (
      connection.readyState === WebSocket.CLOSING ||
      connection.readyState === WebSocket.CLOSED
    ) {
      closeConnection();
      openStream(id);
      return;
    }
    if (connection.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    if (
      lastPingSentAt !== undefined &&
      now - lastPingSentAt > STREAM_HEARTBEAT_TIMEOUT_MS
    ) {
      closeConnection();
      openStream(id);
    } else if (
      lastPingSentAt === undefined &&
      now - lastHeartbeatAt >= STREAM_HEARTBEAT_INTERVAL_MS
    ) {
      sendHeartbeat(connection, id, generation);
    }
  };

  const connect = (id: string) => {
    if (disposed) return;
    generation += 1;
    reconnectAttempt = 0;
    closeConnection();
    instanceId = id;
    if (id !== "") {
      openStream(id);
    }
    healthInterval ??= setInterval(checkHealth, STREAM_HEARTBEAT_INTERVAL_MS);
  };

  const ensureConnected = () => {
    if (connection === undefined && instanceId !== "") {
      openStream(instanceId);
    }
  };

  const dispose = () => {
    disposed = true;
    generation += 1;
    instanceId = "";
    if (healthInterval !== undefined) {
      clearInterval(healthInterval);
      healthInterval = undefined;
    }
    closeConnection();
  };

  return { connect, ensureConnected, dispose };
};
