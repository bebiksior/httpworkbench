import { expect, test } from "bun:test";
import { HttpRequestBuffer } from "./requestBuffer";

const encode = (value: string) => new TextEncoder().encode(value);

test("accepts a large first packet when headers are small", () => {
  const body = "a".repeat(16 * 1024);
  const rawRequest = [
    "POST / HTTP/1.1",
    "Host: demo.instances.example.com",
    `Content-Length: ${body.length}`,
    "",
    body,
  ].join("\r\n");

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(rawRequest));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
});

test("waits for the full body when content-length is provided", () => {
  const headers = [
    "POST / HTTP/1.1",
    "Host: demo.instances.example.com",
    "Content-Length: 12",
    "",
    "",
  ].join("\r\n");

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(headers));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(false);

  buffer.append(encode("hello world!"));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
});

test("recognizes a header delimiter split across packets", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode("GET / HTTP/1.1\r\nHost: demo.instances.example.com\r\n\r"),
  );

  expect(buffer.isComplete()).toBe(false);

  buffer.append(encode("\n"));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
});

test("preserves fragmented request bodies while growing", () => {
  const body = "a".repeat(1024 * 1024);
  const rawRequest = encode(
    `POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
  );
  const buffer = new HttpRequestBuffer();

  for (let offset = 0; offset < rawRequest.length; offset += 4096) {
    buffer.append(rawRequest.subarray(offset, offset + 4096));
  }

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
  expect(buffer.getRaw()).toEndWith(body);
});

test("treats a request without content-length as complete after headers", () => {
  const rawRequest = [
    "GET / HTTP/1.1",
    "Host: demo.instances.example.com",
    "",
    "",
  ].join("\r\n");

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(rawRequest));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
});

test("rejects headers larger than the configured limit", () => {
  const oversizedHeaders = `GET / HTTP/1.1\r\nX-Test: ${"a".repeat(8 * 1024)}`;

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(oversizedHeaders));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Headers too large");
});

test("rejects negative content-length values", () => {
  const rawRequest = [
    "POST / HTTP/1.1",
    "Host: demo.instances.example.com",
    "Content-Length: -1",
    "",
    "",
  ].join("\r\n");

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(rawRequest));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Invalid Content-Length");
});

test("rejects non-decimal content-length values", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Content-Length: 5junk",
        "",
        "hello",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Invalid Content-Length");
});

test("accepts matching duplicate content-length values", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Content-Length: 5",
        "Content-Length: 5",
        "",
        "hello",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
});

test("rejects conflicting duplicate content-length values", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Content-Length: 5",
        "Content-Length: 10",
        "",
        "hello",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Conflicting Content-Length headers");
});

test("rejects transfer codings that do not end in chunked", () => {
  for (const codings of ["gzip", "chunked, gzip", "chunked, chunked"]) {
    const buffer = new HttpRequestBuffer();
    buffer.append(
      encode(
        [
          "POST / HTTP/1.1",
          "Host: demo.instances.example.com",
          `Transfer-Encoding: ${codings}`,
          "",
          "",
        ].join("\r\n"),
      ),
    );

    expect(buffer.hasError()).toBe(true);
    expect(buffer.getError()).toBe("Transfer-Encoding is not supported");
  }
});

test("rejects requests with transfer-encoding and content-length", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Transfer-Encoding: chunked",
        "Content-Length: 5",
        "",
        "",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe(
    "Conflicting Transfer-Encoding and Content-Length",
  );
});

test("rejects whitespace before a header colon", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Content-Length : 5",
        "",
        "hello",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Invalid header name");
});

test("rejects obsolete folded headers", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "Content-Length: 5",
        " 5",
        "",
        "hello",
      ].join("\r\n"),
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Obsolete folded headers are not supported");
});

test("returns only the framed request when extra bytes follow", () => {
  const buffer = new HttpRequestBuffer();
  const firstRequest = [
    "POST / HTTP/1.1",
    "Host: demo.instances.example.com",
    "Content-Length: 5",
    "",
    "hello",
  ].join("\r\n");
  buffer.append(
    encode(`${firstRequest}GET /smuggled HTTP/1.1\r\nHost: other\r\n\r\n`),
  );

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(true);
  expect(buffer.getRaw()).toBe(firstRequest);
});

test("rejects bodies larger than the configured limit", () => {
  const rawRequest = [
    "POST / HTTP/1.1",
    "Host: demo.instances.example.com",
    `Content-Length: ${32 * 1024 * 1024 + 1}`,
    "",
    "",
  ].join("\r\n");

  const buffer = new HttpRequestBuffer();
  buffer.append(encode(rawRequest));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Body too large");
});

test("rejects requests larger than headers and body limits combined", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(new Uint8Array(8 * 1024 + 32 * 1024 * 1024 + 1));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Request too large");
});

test("answers a complete request before rejecting the unframed bytes after it", () => {
  const prefix = encode(
    ["POST / HTTP/1.1", "Host: demo.instances.example.com", "", ""].join(
      "\r\n",
    ),
  );
  const rawRequest = new Uint8Array(8 * 1024 + 32 * 1024 * 1024 + 1);
  rawRequest.set(prefix, 0);

  const buffer = new HttpRequestBuffer();
  buffer.append(rawRequest);

  expect(buffer.takeRequest()?.raw).toBe(new TextDecoder().decode(prefix));
  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Headers too large");
});

test("keeps the request prefix when an oversized body cannot be framed", () => {
  const prefix = encode(
    [
      "POST / HTTP/1.1",
      "Host: demo.instances.example.com",
      "Transfer-Encoding: chunked",
      "",
      "2000000",
      "",
    ].join("\r\n"),
  );

  const buffer = new HttpRequestBuffer();
  buffer.append(prefix);
  buffer.append(new Uint8Array(32 * 1024 * 1024 + 8 * 1024));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Request too large");
  expect(buffer.getRaw()).toContain("Host: demo.instances.example.com");
});

const chunkedRequest = [
  "POST /hook HTTP/1.1",
  "Host: demo.instances.example.com",
  "Transfer-Encoding: gzip, chunked",
  "",
  "5;name=value",
  "hello",
  "6",
  " world",
  "0",
  "X-Trailer: yes",
  "",
  "",
].join("\r\n");

test("frames a chunked body with extensions and trailers byte by byte", () => {
  const bytes = encode(`${chunkedRequest}GET /next HTTP/1.1\r\n`);
  const buffer = new HttpRequestBuffer();

  for (let offset = 0; offset < bytes.length; offset += 1) {
    expect(buffer.isComplete()).toBe(false);
    buffer.append(bytes.subarray(offset, offset + 1));
    if (offset === chunkedRequest.length - 1) {
      expect(buffer.isComplete()).toBe(true);
      expect(buffer.takeRequest()).toEqual({
        raw: chunkedRequest,
        method: "POST",
        keepAlive: true,
      });
    }
  }

  expect(buffer.hasError()).toBe(false);
  expect(buffer.isComplete()).toBe(false);
  expect(buffer.getRaw()).toBe("GET /next HTTP/1.1\r\n");
});

test("rejects malformed chunked bodies", () => {
  const head =
    "POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nTransfer-Encoding: chunked\r\n\r\n";
  for (const body of [
    "x\r\nhello\r\n0\r\n\r\n",
    "5\r\nhelloX\r\n0\r\n\r\n",
    "5\nhello\r\n0\r\n\r\n",
    "-1\r\n",
    "123456789\r\n",
    "0\r\nX-Trailer: yes\n\r\n",
  ]) {
    const buffer = new HttpRequestBuffer();
    buffer.append(encode(`${head}${body}`));

    expect(buffer.hasError()).toBe(true);
    expect(buffer.isComplete()).toBe(false);
  }
});

test("rejects chunked bodies larger than the configured limit", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      "POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nTransfer-Encoding: chunked\r\n\r\n2000001\r\n",
    ),
  );

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Body too large");
});

test("splits pipelined requests and skips empty lines between them", () => {
  const first = [
    "POST /a HTTP/1.1",
    "Host: demo.instances.example.com",
    "Content-Length: 5",
    "",
    "hello",
  ].join("\r\n");
  const second = "GET /b HTTP/1.1\r\nHost: demo.instances.example.com\r\n\r\n";
  const buffer = new HttpRequestBuffer();
  buffer.append(encode(`${first}\r\n${second}${second}`));

  expect(buffer.takeRequest()?.raw).toBe(first);
  expect(buffer.takeRequest()?.raw).toBe(second);
  expect(buffer.takeRequest()?.raw).toBe(second);
  expect(buffer.takeRequest()).toBeUndefined();
  expect(buffer.isEmpty()).toBe(true);
});

test("keeps only HTTP/1.1 requests that do not ask to close alive", () => {
  const keepAlive = (requestLine: string, headers: string[] = []) => {
    const buffer = new HttpRequestBuffer();
    buffer.append(
      encode(
        [
          requestLine,
          "Host: demo.instances.example.com",
          ...headers,
          "",
          "",
        ].join("\r\n"),
      ),
    );
    return buffer.takeRequest()?.keepAlive;
  };

  expect(keepAlive("GET / HTTP/1.1")).toBe(true);
  expect(keepAlive("GET / HTTP/1.1", ["Connection: keep-alive"])).toBe(true);
  expect(keepAlive("GET / HTTP/1.1", ["Connection: keep-alive, Close"])).toBe(
    false,
  );
  expect(
    keepAlive("GET / HTTP/1.1", ["Connection: x", "Connection: close"]),
  ).toBe(false);
  expect(keepAlive("GET / HTTP/1.0", ["Connection: keep-alive"])).toBe(false);
  expect(keepAlive("GET /a b HTTP/1.1")).toBe(false);
});

const pipelinedGet = (index: number) =>
  `GET /${index} HTTP/1.1\r\nHost: demo.instances.example.com\r\n\r\n`;

test("splits a long pipeline of small requests in order", () => {
  const count = 10_000;
  const bytes = encode(
    Array.from({ length: count }, (_, index) => pipelinedGet(index)).join(""),
  );
  const buffer = new HttpRequestBuffer();
  for (let offset = 0; offset < bytes.length; offset += 1500) {
    buffer.append(bytes.subarray(offset, offset + 1500));
  }

  for (let index = 0; index < count; index++) {
    expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(index));
  }
  expect(buffer.takeRequest()).toBeUndefined();
  expect(buffer.isEmpty()).toBe(true);
});

test("accepts pipelined requests that together exceed one request's limit", () => {
  const body = "b".repeat(12 * 1024 * 1024);
  const post = (index: number) =>
    `POST /${index} HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
  const buffer = new HttpRequestBuffer();
  buffer.append(encode(`${post(0)}${post(1)}${post(2)}${pipelinedGet(3)}`));

  expect(buffer.hasError()).toBe(false);
  for (let index = 0; index < 3; index++) {
    expect(buffer.takeRequest()?.raw).toBe(post(index));
  }
  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(3));
  expect(buffer.hasError()).toBe(false);
});

test("still limits the size of a request that follows earlier ones", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      `${pipelinedGet(0)}POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nTransfer-Encoding: chunked\r\n\r\n`,
    ),
  );
  const chunk = encode(`1;${"x".repeat(1000)}\r\na\r\n`);
  const chunks = new Uint8Array(chunk.length * 1024);
  for (let offset = 0; offset < chunks.length; offset += chunk.length) {
    chunks.set(chunk, offset);
  }

  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(0));
  for (let sent = 0; sent <= 8 * 1024 * 1024 + 32 * 1024 * 1024;) {
    buffer.append(chunks);
    sent += chunks.length;
  }

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Request too large");
});

test("reports a backlog once a complete request has enough bytes queued behind it", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(encode(pipelinedGet(0)));
  expect(buffer.hasBacklog()).toBe(false);

  buffer.append(encode(pipelinedGet(1).repeat(2048)));
  expect(buffer.hasBacklog()).toBe(true);

  while (buffer.hasBacklog()) {
    buffer.takeRequest();
  }
  expect(buffer.isComplete()).toBe(true);
});

test("does not report a backlog while the first request is still arriving", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(
    encode(
      `POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: 1048576\r\n\r\n${"a".repeat(512 * 1024)}`,
    ),
  );

  expect(buffer.isComplete()).toBe(false);
  expect(buffer.hasBacklog()).toBe(false);
});

test("skips at most one empty line before a request", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(encode("\r\n"));
  expect(buffer.isEmpty()).toBe(false);
  expect(buffer.hasError()).toBe(false);

  buffer.append(encode("\r\n"));

  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Invalid request line");
});

test("skips one empty line again for each following request", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(encode(`\r\n${pipelinedGet(0)}\r\n${pipelinedGet(1)}`));

  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(0));
  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(1));
  expect(buffer.isEmpty()).toBe(true);
});

test("bounds bytes queued behind a complete request", () => {
  const buffer = new HttpRequestBuffer();
  buffer.append(encode(pipelinedGet(0)));
  buffer.append(new Uint8Array(65 * 1024 * 1024));

  expect(buffer.hasError()).toBe(false);
  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(0));
  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Too many pipelined requests");
});

test("bounds bytes queued after the chunk that completes a request", () => {
  const buffer = new HttpRequestBuffer();
  const oversized = new Uint8Array(66 * 1024 * 1024);
  oversized.set(encode(pipelinedGet(0)));
  buffer.append(oversized);

  expect(buffer.takeRequest()?.raw).toBe(pipelinedGet(0));
  expect(buffer.hasError()).toBe(true);
  expect(buffer.getError()).toBe("Too many pipelined requests");
});
