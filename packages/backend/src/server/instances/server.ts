import { listen, type Socket } from "bun";
import {
  findInstanceRoute,
  parseRequestTarget,
  routeKey,
  routeLabel,
  type Log,
} from "shared";
import { addLogWithOutcome, queueLog } from "../../storage";
import {
  getServableInstanceById,
  type ServableInstance,
} from "../../storage/repositories/instances";
import { broadcastLog } from "./logStream";
import { HttpRequestBuffer, type BufferedRequest } from "./httpBuffer";
import {
  addConnectionClose,
  adjustContentLength,
  createErrorResponse,
  describeResponseFraming,
  getHeaderValue,
  getInstanceIDFromHost,
  stripInternalHeaders,
  type ResponseFraming,
} from "./utils";

type SocketData = {
  buffer: HttpRequestBuffer;
  reading: boolean;
  serving: boolean;
  closed: boolean;
  output: Uint8Array[];
  endAfterFlush: boolean;
  peerEnded: boolean;
  flushed?: () => void;
};

type InstanceSocket = Socket<SocketData>;

const defaultConnectionTimeoutSeconds = 30;
const INTERNAL_HEADER_NAMES = ["x-internal-real-ip"];
const responseEncoder = new TextEncoder();
const maxCachedResponseBytes = 64 * 1024 * 1024;

type CachedResponse = {
  raw: string;
  encoded: Uint8Array;
  framing: ResponseFraming;
  size: number;
};

const responseCache = new Map<string, CachedResponse>();
let cachedResponseBytes = 0;

export const resetInstanceResponseCacheForTests = () => {
  responseCache.clear();
  cachedResponseBytes = 0;
};

const selectInstanceResponse = (
  instance: ServableInstance,
  rawRequest: string,
): { cacheKey: string; raw: string; route?: string } => {
  const target = parseRequestTarget(rawRequest);
  const route =
    target === undefined
      ? undefined
      : findInstanceRoute(instance.routes, target.method, target.path);
  return route === undefined
    ? { cacheKey: instance.id, raw: instance.raw }
    : {
        cacheKey: `${instance.id} ${routeKey(route)}`,
        raw: route.raw,
        route: routeLabel(route),
      };
};

const encodeInstanceResponse = (response: {
  cacheKey: string;
  raw: string;
}): CachedResponse => {
  const { cacheKey, raw } = response;
  const cached = responseCache.get(cacheKey);
  if (cached?.raw === raw) {
    cached.raw = raw;
    responseCache.delete(cacheKey);
    responseCache.set(cacheKey, cached);
    return cached;
  }

  if (cached !== undefined) {
    responseCache.delete(cacheKey);
    cachedResponseBytes -= cached.size;
  }

  const normalized = adjustContentLength(raw);
  const encoded = responseEncoder.encode(normalized);
  const size = encoded.byteLength + raw.length * 2;
  const entry = {
    raw,
    encoded,
    framing: describeResponseFraming(normalized),
    size,
  };
  if (size > maxCachedResponseBytes) {
    return entry;
  }

  while (cachedResponseBytes + size > maxCachedResponseBytes) {
    const oldestId = responseCache.keys().next().value;
    if (oldestId === undefined) {
      break;
    }
    const oldest = responseCache.get(oldestId);
    responseCache.delete(oldestId);
    cachedResponseBytes -= oldest?.size ?? 0;
  }

  responseCache.set(cacheKey, entry);
  cachedResponseBytes += size;
  return entry;
};

type Reply = { bytes: Uint8Array; keepOpen: boolean };

const errorReply = (status: string, message: string): Reply => ({
  bytes: createErrorResponse(status, message),
  keepOpen: false,
});

const instanceReply = (
  response: CachedResponse,
  request: BufferedRequest,
): Reply => {
  const { framing } = response;
  const keepOpen =
    request.keepAlive &&
    framing.reusable &&
    (request.method !== "HEAD" || framing.emptyBody);
  if (keepOpen || !request.keepAlive || !framing.canSignalClose) {
    return { bytes: response.encoded, keepOpen };
  }
  return { bytes: addConnectionClose(response.encoded), keepOpen };
};

const createHttpLog = (
  instanceId: string,
  address: string,
  rawRequest: string,
  route?: string,
): Log => ({
  id: crypto.randomUUID(),
  instanceId,
  type: "http",
  timestamp: Date.now(),
  address,
  raw: rawRequest,
  ...(route === undefined ? {} : { route }),
});

const tryLogInteraction = <T>(
  socket: Socket<T>,
  rawRequest: string,
): boolean => {
  try {
    const host = getHeaderValue(rawRequest, "host");
    if (host === undefined || host === "") {
      return false;
    }

    const result = getInstanceIDFromHost(host);
    if (result.kind === "error") {
      return false;
    }

    const instance = getServableInstanceById(result.instanceId);
    if (instance === undefined) {
      return false;
    }

    const clientAddress =
      getHeaderValue(rawRequest, "x-internal-real-ip") ?? socket.remoteAddress;
    const rawWithoutInternalHeaders = stripInternalHeaders(
      rawRequest,
      INTERNAL_HEADER_NAMES,
    );
    const log = createHttpLog(
      instance.id,
      clientAddress,
      rawWithoutInternalHeaders,
    );

    const outcome = addLogWithOutcome(log);
    if (!outcome.tombstoned) {
      broadcastLog(log);
    }
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
};

const handleRequest = async (
  socket: InstanceSocket,
  request: BufferedRequest,
): Promise<Reply> => {
  let didLog = false;
  try {
    const rawRequest = request.raw;
    const host = getHeaderValue(rawRequest, "host");
    if (host === undefined || host === "") {
      return errorReply("400 Bad Request", "Missing Host header");
    }

    const result = getInstanceIDFromHost(host);
    if (result.kind === "error") {
      return errorReply("400 Bad Request", result.error);
    }

    const instance = getServableInstanceById(result.instanceId);
    if (!instance) {
      return errorReply("400 Bad Request", "Instance not found");
    }

    const clientAddress =
      getHeaderValue(rawRequest, "x-internal-real-ip") ?? socket.remoteAddress;
    const rawWithoutInternalHeaders = stripInternalHeaders(
      rawRequest,
      INTERNAL_HEADER_NAMES,
    );
    const response = selectInstanceResponse(instance, rawRequest);
    const log = createHttpLog(
      instance.id,
      clientAddress,
      rawWithoutInternalHeaders,
      response.route,
    );

    const outcome = await queueLog(log);
    if (!outcome.tombstoned) {
      broadcastLog(log);
    }
    didLog = true;

    return instanceReply(encodeInstanceResponse(response), request);
  } catch (error) {
    console.error(error);
    if (!didLog) {
      tryLogInteraction(socket, request.raw);
    }
    return errorReply("500 Internal Server Error", "Something went wrong");
  }
};

// Bun does not buffer socket writes, so whatever write() does not accept has
// to wait for drain, and the socket may only end once all of it is out.
const flushOutput = (socket: InstanceSocket): void => {
  const state = socket.data;
  while (state.output.length > 0) {
    const chunk = state.output[0];
    if (chunk === undefined) {
      break;
    }
    const written = socket.write(chunk);
    if (written < 0) {
      state.output = [];
      break;
    }
    if (written < chunk.byteLength) {
      state.output[0] = chunk.subarray(written);
      return;
    }
    state.output.shift();
  }
  if (state.endAfterFlush) {
    socket.end();
  }
  state.flushed?.();
  state.flushed = undefined;
};

const send = (
  socket: InstanceSocket,
  bytes: Uint8Array,
  end: boolean,
): Promise<void> | undefined => {
  const state = socket.data;
  state.output.push(bytes);
  state.endAfterFlush = end;
  flushOutput(socket);
  if (state.output.length === 0 || state.closed) {
    return undefined;
  }
  return new Promise((resolve) => {
    state.flushed = resolve;
  });
};

// Pipelined requests wait in the buffer while an earlier response drains, so
// reading stops once enough is queued instead of buffering without bound.
const updateReading = (socket: InstanceSocket): void => {
  const state = socket.data;
  const reading = !state.buffer.hasBacklog();
  if (reading === state.reading) {
    return;
  }
  state.reading = reading;
  if (reading) {
    socket.resume();
  } else {
    socket.pause();
  }
};

const serve = async (
  socket: InstanceSocket,
  connectionTimeoutSeconds: number,
): Promise<void> => {
  const state = socket.data;
  state.serving = true;
  try {
    while (!state.closed && !state.endAfterFlush) {
      const request = state.buffer.takeRequest();
      updateReading(socket);
      if (request === undefined) {
        if (state.buffer.hasError()) {
          tryLogInteraction(socket, state.buffer.getRaw());
          await send(
            socket,
            createErrorResponse("400 Bad Request", state.buffer.getError()),
            true,
          );
        } else if (state.peerEnded) {
          socket.end();
        }
        return;
      }

      const reply = await handleRequest(socket, request);
      if (state.closed) {
        return;
      }
      await send(socket, reply.bytes, !reply.keepOpen);
      if (reply.keepOpen) {
        socket.timeout(connectionTimeoutSeconds);
      }
    }
  } finally {
    state.serving = false;
  }
};

export const createInstancesServer = (
  port: number,
  listenFn: typeof listen = listen,
  connectionTimeoutSeconds = defaultConnectionTimeoutSeconds,
) => {
  const server = listenFn<SocketData>({
    hostname: "0.0.0.0",
    port,
    // Clients that send FIN after their request still read the response.
    allowHalfOpen: true,
    socket: {
      open(socket) {
        socket.data = {
          buffer: new HttpRequestBuffer(),
          reading: true,
          serving: false,
          closed: false,
          output: [],
          endAfterFlush: false,
          peerEnded: false,
        };
        socket.timeout(connectionTimeoutSeconds);
      },
      data(socket, data) {
        const state = socket.data;
        if (state.endAfterFlush) {
          return;
        }
        // Bun's timeout is not pushed back by traffic, so every request gets
        // its own deadline from its first byte.
        if (state.buffer.isEmpty()) {
          socket.timeout(connectionTimeoutSeconds);
        }
        state.buffer.append(new Uint8Array(data));
        if (state.serving) {
          updateReading(socket);
          return undefined;
        }
        return serve(socket, connectionTimeoutSeconds);
      },
      // Bun only calls this; without it a timed-out socket stays open.
      timeout(socket) {
        socket.end();
      },
      drain(socket) {
        socket.timeout(connectionTimeoutSeconds);
        flushOutput(socket);
      },
      end(socket) {
        socket.data.peerEnded = true;
        if (!socket.data.serving) {
          socket.end();
        }
      },
      close(socket) {
        socket.data.closed = true;
        socket.data.flushed?.();
      },
    },
  });

  console.log(`Instances server running on port ${port}`);
  return server;
};
