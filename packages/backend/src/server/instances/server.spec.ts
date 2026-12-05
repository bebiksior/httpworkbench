import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";

const addLogMock = mock();
const broadcastLogMock = mock();
const getServableInstanceByIdMock = mock();
const listenMock = mock();
let addLogTombstoned = false;

mock.module("../../config", () => ({
  dnsConfig: {
    instancesDomain: "instances.example.com",
  },
}));

const addLogWithOutcome = (log: unknown) => {
  addLogMock(log);
  return { log, tombstoned: addLogTombstoned };
};

mock.module("../../storage", () => ({
  addLogWithOutcome,
  queueLog: async (log: unknown) => addLogWithOutcome(log),
}));

mock.module("../../storage/repositories/instances", () => ({
  getServableInstanceById: getServableInstanceByIdMock,
}));

mock.module("./logStream", () => ({
  broadcastLog: broadcastLogMock,
}));

const { createInstancesServer, resetInstanceResponseCacheForTests } =
  await import("./server");

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);

const createRawRequest = (
  headers: string[],
  body = "",
  requestLine = "GET / HTTP/1.1",
) => {
  return [requestLine, ...headers, "", body].join("\r\n");
};

const createStaticInstance = (
  raw: string,
  routes: Array<{ method?: string; path: string; raw: string }> = [],
) => ({
  id: "demo",
  raw,
  routes,
});

const createSocket = () => ({
  data: undefined as { buffer: unknown } | undefined,
  end: mock(),
  pause: mock(),
  remoteAddress: "198.51.100.10",
  resume: mock(),
  timeout: mock(),
  write: mock(),
});

type ServerHandlers = {
  open: (socket: ReturnType<typeof createSocket>) => void;
  error: (socket: ReturnType<typeof createSocket>, error: Error) => void;
  data: (
    socket: ReturnType<typeof createSocket>,
    data: Uint8Array,
  ) => Promise<void>;
};

type ListenOptions = {
  socket: ServerHandlers;
};

describe("createInstancesServer", () => {
  let handlers: ServerHandlers;

  beforeEach(() => {
    mock.clearAllMocks();
    addLogMock.mockReset();
    addLogTombstoned = false;
    resetInstanceResponseCacheForTests();
    spyOn(console, "error").mockImplementation(() => undefined);
    spyOn(console, "log").mockImplementation(() => undefined);

    listenMock.mockReturnValue({
      stop: mock(),
    });

    createInstancesServer(8082, listenMock);

    const options = listenMock.mock.calls[0]?.[0] as ListenOptions | undefined;
    if (options === undefined) {
      throw new Error("listen was not called");
    }
    handlers = options.socket;
  });

  afterEach(() => {
    mock.restore();
  });

  test("configures a timeout when a socket opens", () => {
    const socket = createSocket();

    handlers.open(socket);

    expect(socket.timeout).toHaveBeenCalledWith(30);
    expect(socket.data).toBeDefined();
  });

  test("returns a bad request response when the host header is missing", async () => {
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(socket, encode(createRawRequest([])));

    expect(getServableInstanceByIdMock).not.toHaveBeenCalled();
    expect(decode(socket.write.mock.calls[0]?.[0])).toContain(
      "400 Bad Request",
    );
    expect(decode(socket.write.mock.calls[0]?.[0])).toContain(
      "Missing Host header",
    );
    expect(addLogMock).not.toHaveBeenCalled();
    expect(broadcastLogMock).not.toHaveBeenCalled();
    expect(socket.end).toHaveBeenCalledTimes(1);
  });

  test("ends the socket instead of rejecting when writing a reply throws", async () => {
    const socket = createSocket();
    socket.write.mockImplementation(() => {
      throw new Error("socket write failed");
    });

    handlers.open(socket);
    await handlers.data(socket, encode(createRawRequest([])));

    expect(console.error).toHaveBeenCalledWith(
      new Error("socket write failed"),
    );
    expect(socket.end).toHaveBeenCalledTimes(1);
  });

  test("ends sockets that report an error", () => {
    const socket = createSocket();
    handlers.open(socket);

    handlers.error(socket, new Error("reset"));

    expect(socket.end).toHaveBeenCalledTimes(1);
  });

  test("logs oversized requests when they can be attributed to an instance", async () => {
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance("HTTP/1.1 200 OK\r\n\r\nok"),
    );
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(
      socket,
      encode(
        createRawRequest([
          "Host: demo.instances.example.com",
          `Content-Length: ${32 * 1024 * 1024 + 1}`,
          "X-Internal-Real-IP: 203.0.113.42",
        ]),
      ),
    );

    expect(addLogMock).toHaveBeenCalledTimes(1);
    expect(addLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "203.0.113.42",
        instanceId: "demo",
        raw: [
          "GET / HTTP/1.1",
          "Host: demo.instances.example.com",
          `Content-Length: ${32 * 1024 * 1024 + 1}`,
          "",
          "",
        ].join("\r\n"),
      }),
    );
    expect(broadcastLogMock).toHaveBeenCalledWith(
      addLogMock.mock.calls[0]?.[0],
    );
    expect(decode(socket.write.mock.calls[0]?.[0])).toContain("Body too large");
  });

  test("does not broadcast a log when moderation tombstones an instance", async () => {
    addLogTombstoned = true;
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance("HTTP/1.1 200 OK\r\n\r\nok"),
    );
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(
      socket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );

    expect(broadcastLogMock).not.toHaveBeenCalled();
  });

  test("logs sanitized requests and writes large static responses", async () => {
    const body = "a".repeat(1024 * 1024);
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance(
        [
          "HTTP/1.1 200 OK",
          "Content-Type: text/plain",
          "Content-Length: 0",
          "",
          body,
        ].join("\r\n"),
      ),
    );
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(
      socket,
      encode(
        createRawRequest([
          "Host: demo.instances.example.com",
          "X-Internal-Real-IP: 203.0.113.42",
        ]),
      ),
    );

    expect(addLogMock).toHaveBeenCalledTimes(1);
    expect(addLogMock).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "203.0.113.42",
        instanceId: "demo",
        raw: "GET / HTTP/1.1\r\nHost: demo.instances.example.com\r\n\r\n",
        type: "http",
      }),
    );
    expect(broadcastLogMock).toHaveBeenCalledWith(
      addLogMock.mock.calls[0]?.[0],
    );

    const rawResponse = decode(socket.write.mock.calls[0]?.[0]);
    expect(rawResponse).toContain(`Content-Length: ${body.length}`);
    expect(rawResponse.endsWith(body)).toBe(true);
    expect(socket.end).not.toHaveBeenCalled();
  });

  test("persists and broadcasts complete large HTTP interactions", async () => {
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance("HTTP/1.1 200 OK\r\n\r\nok"),
    );
    const body = "a".repeat(2 * 1024 * 1024);
    const rawRequest = [
      "POST / HTTP/1.1",
      "Host: demo.instances.example.com",
      `Content-Length: ${body.length}`,
      "",
      body,
    ].join("\r\n");
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(socket, encode(rawRequest));

    const persistedLog = addLogMock.mock.calls[0]?.[0] as
      { raw: string } | undefined;
    expect(persistedLog?.raw).toBe(rawRequest);
    expect(broadcastLogMock).toHaveBeenCalledWith(persistedLog);
  });

  test("does not serve a cached response after raw content changes", async () => {
    getServableInstanceByIdMock
      .mockReturnValueOnce(createStaticInstance("HTTP/1.1 200 OK\r\n\r\nfirst"))
      .mockReturnValueOnce(
        createStaticInstance("HTTP/1.1 200 OK\r\n\r\nsecond"),
      );
    const firstSocket = createSocket();
    const secondSocket = createSocket();

    handlers.open(firstSocket);
    await handlers.data(
      firstSocket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );
    handlers.open(secondSocket);
    await handlers.data(
      secondSocket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );

    expect(decode(firstSocket.write.mock.calls[0]?.[0])).toEndWith("first");
    expect(decode(secondSocket.write.mock.calls[0]?.[0])).toEndWith("second");
  });

  test("reuses the encoded response while raw content is unchanged", async () => {
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance("HTTP/1.1 200 OK\r\n\r\ncached"),
    );
    const firstSocket = createSocket();
    const secondSocket = createSocket();

    handlers.open(firstSocket);
    await handlers.data(
      firstSocket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );
    handlers.open(secondSocket);
    await handlers.data(
      secondSocket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );

    expect(secondSocket.write.mock.calls[0]?.[0]).toBe(
      firstSocket.write.mock.calls[0]?.[0],
    );
  });

  test("returns a bad request response when the instance does not exist", async () => {
    getServableInstanceByIdMock.mockReturnValue(undefined);
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(
      socket,
      encode(createRawRequest(["Host: missing.instances.example.com"])),
    );

    expect(addLogMock).not.toHaveBeenCalled();
    expect(broadcastLogMock).not.toHaveBeenCalled();
    expect(decode(socket.write.mock.calls[0]?.[0])).toContain(
      "Instance not found",
    );
  });

  test("returns an internal server error when log persistence throws", async () => {
    getServableInstanceByIdMock.mockReturnValue(
      createStaticInstance("HTTP/1.1 200 OK\r\n\r\nok"),
    );
    addLogMock.mockImplementation(() => {
      throw new Error("write failed");
    });
    const socket = createSocket();

    handlers.open(socket);
    await handlers.data(
      socket,
      encode(createRawRequest(["Host: demo.instances.example.com"])),
    );

    expect(addLogMock).toHaveBeenCalledTimes(2);
    expect(broadcastLogMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
    expect(decode(socket.write.mock.calls[0]?.[0])).toContain(
      "500 Internal Server Error",
    );
  });

  test.each([
    { requestLine: "GET / HTTP/1.1", expected: "fallback", route: undefined },
    {
      requestLine: "GET /callback?x=1 HTTP/1.1",
      expected: "callback",
      route: "GET /callback",
    },
    {
      requestLine: "POST /callback HTTP/1.1",
      expected: "post-callback",
      route: "POST /callback",
    },
    {
      requestLine: "HEAD /callback HTTP/1.1",
      expected: "callback",
      route: "GET /callback",
    },
    {
      requestLine: "GET /assets/app.js HTTP/1.1",
      expected: "assets",
      route: "/assets/*",
    },
    {
      requestLine: "GET http://demo.instances.example.com/callback HTTP/1.1",
      expected: "callback",
      route: "GET /callback",
    },
  ])(
    "serves the matching path response for $requestLine",
    async ({ requestLine, expected, route }) => {
      getServableInstanceByIdMock.mockReturnValue(
        createStaticInstance("HTTP/1.1 200 OK\r\n\r\nfallback", [
          {
            method: "GET",
            path: "/callback",
            raw: "HTTP/1.1 200 OK\r\n\r\ncallback",
          },
          {
            method: "POST",
            path: "/callback",
            raw: "HTTP/1.1 201 Created\r\n\r\npost-callback",
          },
          { path: "/assets/*", raw: "HTTP/1.1 200 OK\r\n\r\nassets" },
        ]),
      );
      const socket = createSocket();

      handlers.open(socket);
      await handlers.data(
        socket,
        encode(
          createRawRequest(
            ["Host: demo.instances.example.com"],
            "",
            requestLine,
          ),
        ),
      );

      expect(decode(socket.write.mock.calls[0]?.[0])).toEndWith(expected);
      expect(addLogMock).toHaveBeenCalledTimes(1);
      expect(addLogMock.mock.calls[0]?.[0]?.route).toBe(route);
    },
  );
});
