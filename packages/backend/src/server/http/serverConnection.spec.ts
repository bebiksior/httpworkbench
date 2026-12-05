import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { connect, type Socket } from "node:net";

const loggedRequests: string[] = [];
const instances = new Map<string, string>();
let logCommit: Promise<void> = Promise.resolve();

mock.module("../../config", () => ({
  dnsConfig: { instancesDomain: "instances.example.com" },
}));

const addLogWithOutcome = (log: { raw: string }) => {
  loggedRequests.push(log.raw);
  return { log, tombstoned: false };
};

mock.module("../../storage", () => ({
  addLogWithOutcome,
  queueLog: async (log: { raw: string }) => {
    const outcome = addLogWithOutcome(log);
    await logCommit;
    return outcome;
  },
}));

mock.module("../../storage/repositories/instances", () => ({
  getServableInstanceById: (id: string) => {
    const raw = instances.get(id);
    return raw === undefined ? undefined : { id, raw, routes: [] };
  },
}));

mock.module("../instances/logStream", () => ({
  broadcastLog: () => undefined,
}));

const { createInstancesServer } = await import("./server");

const originalLog = console.log;
console.log = () => undefined;
const server = createInstancesServer(0);
const quickTimeoutServer = createInstancesServer(0, undefined, 1);
console.log = originalLog;

afterAll(() => {
  server.stop(true);
  quickTimeoutServer.stop(true);
});

type Connection = {
  socket: Socket;
  received: () => string;
  waitFor: (predicate: (received: string) => boolean) => Promise<string>;
  closed: Promise<string>;
};

const open = async (port = server.port): Promise<Connection> => {
  const socket = connect(port, "127.0.0.1");
  socket.setEncoding("latin1");
  let received = "";
  let wake = () => undefined as void;
  socket.on("data", (chunk: string) => {
    received += chunk;
    wake();
  });
  const closed = new Promise<string>((resolve) => {
    socket.on("close", () => {
      wake();
      resolve(received);
    });
  });
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  return {
    socket,
    received: () => received,
    closed,
    waitFor: async (predicate) => {
      while (!predicate(received)) {
        if (socket.closed) {
          throw new Error(`Connection closed after: ${received}`);
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      return received;
    },
  };
};

const get = (path: string, host = "demo", headers: string[] = []) =>
  [
    `GET ${path} HTTP/1.1`,
    `Host: ${host}.instances.example.com`,
    ...headers,
    "",
    "",
  ].join("\r\n");

const okResponse =
  "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nhello";

const countOf = (value: string, part: string) => value.split(part).length - 1;

describe("instance server connections", () => {
  beforeEach(() => {
    logCommit = Promise.resolve();
    loggedRequests.length = 0;
    instances.clear();
    instances.set(
      "demo",
      "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhello",
    );
  });

  test("serves two requests on one connection", async () => {
    const connection = await open();

    connection.socket.write(get("/first"));
    await connection.waitFor((received) => received === okResponse);
    connection.socket.write(get("/second"));
    await connection.waitFor(
      (received) => received === `${okResponse}${okResponse}`,
    );

    expect(connection.socket.closed).toBe(false);
    expect(loggedRequests).toEqual([get("/first"), get("/second")]);
    connection.socket.end();
  });

  test("logs and answers each pipelined request once while a log commit is pending", async () => {
    const commit = Promise.withResolvers<void>();
    logCommit = commit.promise;
    const connection = await open();

    connection.socket.write(get("/one"));
    while (loggedRequests.length === 0) {
      await Bun.sleep(5);
    }
    connection.socket.write(get("/two"));
    await Bun.sleep(50);
    connection.socket.write(get("/three"));
    await Bun.sleep(50);
    expect(loggedRequests).toEqual([get("/one")]);
    expect(connection.received()).toBe("");
    commit.resolve();
    await connection.waitFor(
      (received) => countOf(received, "HTTP/1.1 200 OK") === 3,
    );
    await Bun.sleep(50);

    expect(connection.received()).toBe(okResponse.repeat(3));
    expect(loggedRequests).toEqual([get("/one"), get("/two"), get("/three")]);
    connection.socket.end();
  });

  test("answers pipelined length, chunked and bodiless requests in order", async () => {
    const lengthRequest =
      "POST /a HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: 11\r\n\r\nhello world";
    const chunkedRequest =
      "POST /b HTTP/1.1\r\nHost: demo.instances.example.com\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n";
    const connection = await open();

    connection.socket.write(`${lengthRequest}${chunkedRequest}${get("/c")}`);
    await connection.waitFor(
      (received) => countOf(received, "HTTP/1.1 200 OK") === 3,
    );

    expect(connection.received()).toBe(okResponse.repeat(3));
    expect(loggedRequests).toEqual([lengthRequest, chunkedRequest, get("/c")]);
    connection.socket.end();
  });

  test("closes after a request that asks to close without changing the response", async () => {
    const connection = await open();

    connection.socket.write(get("/", "demo", ["Connection: close"]));

    expect(await connection.closed).toBe(okResponse);
  });

  test("closes after HTTP/1.0 requests", async () => {
    const connection = await open();

    connection.socket.write(
      "GET / HTTP/1.0\r\nHost: demo.instances.example.com\r\n\r\n",
    );

    expect(await connection.closed).toBe(okResponse);
  });

  test("keeps a response that closes the connection itself byte for byte", async () => {
    const raw =
      "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 3\r\n\r\nbye";
    instances.set("closing", raw);
    const connection = await open();

    connection.socket.write(get("/", "closing"));

    expect(await connection.closed).toBe(raw);
  });

  test("closes without a header after a response the client cannot frame", async () => {
    instances.set("partial", "HTTP/1.1 200 OK");
    const connection = await open();

    connection.socket.write(get("/", "partial"));

    expect(await connection.closed).toBe("HTTP/1.1 200 OK");
  });

  test("signals the close when a response would leave bytes the client does not read", async () => {
    instances.set("nocontent", "HTTP/1.1 204 No Content\r\n\r\nunexpected");
    const head = await open();
    head.socket.write(
      "HEAD / HTTP/1.1\r\nHost: demo.instances.example.com\r\n\r\n",
    );
    const noContent = await open();
    noContent.socket.write(get("/", "nocontent"));

    expect(await head.closed).toBe(
      "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello",
    );
    expect(await noContent.closed).toBe(
      "HTTP/1.1 204 No Content\r\nContent-Length: 10\r\nConnection: close\r\n\r\nunexpected",
    );
  });

  test("delivers large responses to slow readers before the next request", async () => {
    const body = "x".repeat(8 * 1024 * 1024);
    instances.set("large", `HTTP/1.1 200 OK\r\n\r\n${body}`);
    const largeResponse = `HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
    const connection = await open();

    connection.socket.pause();
    connection.socket.write(`${get("/", "large")}${get("/")}`);
    await Bun.sleep(100);
    connection.socket.resume();
    await connection.waitFor(
      (received) =>
        received.length === largeResponse.length + okResponse.length,
    );

    expect(connection.received()).toBe(`${largeResponse}${okResponse}`);
    connection.socket.end();
  });

  test("answers pipelined requests that together exceed one request's limit while a response drains", async () => {
    const largeBody = "x".repeat(8 * 1024 * 1024);
    instances.set("large", `HTTP/1.1 200 OK\r\n\r\n${largeBody}`);
    const largeResponse = `HTTP/1.1 200 OK\r\nContent-Length: ${largeBody.length}\r\n\r\n${largeBody}`;
    const body = "b".repeat(12 * 1024 * 1024);
    const post = `POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
    const connection = await open();

    connection.socket.pause();
    connection.socket.write(
      `${get("/", "large")}${post}${post}${post}${get("/last")}`,
    );
    await Bun.sleep(200);
    connection.socket.resume();
    const expectedLength = largeResponse.length + okResponse.length * 4;
    await connection.waitFor((received) => received.length >= expectedLength);

    expect(connection.received()).toBe(
      `${largeResponse}${okResponse.repeat(4)}`,
    );
    expect(loggedRequests).toEqual([
      get("/", "large"),
      post,
      post,
      post,
      get("/last"),
    ]);
    connection.socket.end();
  });

  test("answers a long pipeline of small requests in order", async () => {
    const requests = Array.from({ length: 1000 }, (_, index) =>
      get(`/${index}`),
    );
    const connection = await open();

    connection.socket.write(requests.join(""));
    await connection.waitFor(
      (received) => received.length >= okResponse.length * requests.length,
    );

    expect(connection.received()).toBe(okResponse.repeat(requests.length));
    expect(loggedRequests).toEqual(requests);
    connection.socket.end();
  });

  test("rejects a request it cannot frame and closes", async () => {
    const request =
      "POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nTransfer-Encoding: gzip\r\n\r\n";
    const connection = await open();

    connection.socket.write(request);

    expect(await connection.closed).toBe(
      "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain\r\nContent-Length: 34\r\nConnection: close\r\n\r\nTransfer-Encoding is not supported",
    );
    expect(loggedRequests).toEqual([request]);
  });

  test("closes idle connections and requests that never finish", async () => {
    const idle = await open(quickTimeoutServer.port);
    const stalled = await open(quickTimeoutServer.port);

    idle.socket.write(get("/"));
    await idle.waitFor((received) => received === okResponse);
    stalled.socket.write("GET / HTTP/1.1\r\nHost: demo.instances");

    expect(await idle.closed).toBe(okResponse);
    expect(await stalled.closed).toBe("");
  }, 15_000);

  test("answers a client that half-closes after its requests", async () => {
    const connection = await open();

    connection.socket.end(`${get("/a")}${get("/b")}`);

    expect(await connection.closed).toBe(okResponse.repeat(2));
  });
});
