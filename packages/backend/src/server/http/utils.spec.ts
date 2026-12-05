import { describe, expect, test } from "bun:test";
import {
  addConnectionClose,
  adjustContentLength,
  describeResponseFraming,
  getHeaderValue,
  parseInstanceIdFromHost,
  stripInternalHeaders,
} from "./utils";

describe("parseInstanceIdFromHost", () => {
  test("extracts the instance id from an instances subdomain host", () => {
    expect(
      parseInstanceIdFromHost(
        "demo.instances.example.com",
        "instances.example.com",
      ),
    ).toEqual({
      kind: "ok",
      instanceId: "demo",
    });
  });

  test("accepts hosts under an alias of the instances domain", () => {
    expect(
      parseInstanceIdFromHost("demo.instances.example.com", "hwbin.com", [
        "instances.example.com",
      ]),
    ).toEqual({ kind: "ok", instanceId: "demo" });
    expect(
      parseInstanceIdFromHost("demo.other.example.com", "hwbin.com", [
        "instances.example.com",
      ]),
    ).toEqual({
      kind: "error",
      error: "Host does not end with instances domain",
    });
  });

  test("uses the last host label before instances domain as instance id", () => {
    expect(
      parseInstanceIdFromHost(
        "team.demo.instances.example.com",
        "instances.example.com",
      ),
    ).toEqual({
      kind: "ok",
      instanceId: "demo",
    });
  });

  test("ignores a host port when extracting the instance id", () => {
    expect(
      parseInstanceIdFromHost(
        "demo.instances.example.com:443",
        "instances.example.com",
      ),
    ).toEqual({
      kind: "ok",
      instanceId: "demo",
    });
  });

  test("returns an error when host does not belong to instances subdomain", () => {
    expect(
      parseInstanceIdFromHost("demo.api.example.com", "instances.example.com"),
    ).toEqual({
      kind: "error",
      error: "Host does not end with instances domain",
    });
  });

  test("returns an error when instance id is missing", () => {
    expect(
      parseInstanceIdFromHost("instances.example.com", "instances.example.com"),
    ).toEqual({
      kind: "error",
      error: "Host is empty",
    });
  });
});

describe("stripInternalHeaders", () => {
  test("removes selected headers case-insensitively", () => {
    const rawRequest = [
      "GET / HTTP/1.1",
      "Host: demo.instances.example.com",
      "X-Internal-Real-IP: 127.0.0.1",
      "x-internal-debug-id: test",
      "",
      "",
    ].join("\r\n");

    const stripped = stripInternalHeaders(rawRequest, [
      "x-internal-real-ip",
      "x-internal-debug-id",
    ]);

    expect(stripped).not.toContain("X-Internal-Real-IP");
    expect(stripped).not.toContain("x-internal-debug-id");
    expect(stripped).toContain("Host: demo.instances.example.com");
  });

  test("keeps body lines that look like internal headers", () => {
    const rawRequest = [
      "POST / HTTP/1.1",
      "Host: demo.instances.example.com",
      "X-Internal-Real-IP: 127.0.0.1",
      "",
      "x-internal-real-ip: in the body",
      "next line",
    ].join("\r\n");

    expect(stripInternalHeaders(rawRequest, ["x-internal-real-ip"])).toBe(
      [
        "POST / HTTP/1.1",
        "Host: demo.instances.example.com",
        "",
        "x-internal-real-ip: in the body",
        "next line",
      ].join("\r\n"),
    );
  });
});

describe("getHeaderValue", () => {
  test("reads header values case-insensitively", () => {
    const rawRequest = [
      "GET / HTTP/1.1",
      "HOST: demo.instances.example.com",
      "X-Test: value",
      "",
      "",
    ].join("\r\n");

    expect(getHeaderValue(rawRequest, "host")).toBe(
      "demo.instances.example.com",
    );
    expect(getHeaderValue(rawRequest, "x-test")).toBe("value");
  });

  test("reads headers from partial requests without a header terminator", () => {
    const rawRequest =
      "POST / HTTP/1.1\r\nHost: demo.instances.example.com\r\nContent-Length: 42";

    expect(getHeaderValue(rawRequest, "host")).toBe(
      "demo.instances.example.com",
    );
  });

  test("stops at the end of the headers", () => {
    const rawRequest = [
      "POST / HTTP/1.1",
      "Host: demo.instances.example.com",
      "",
      "X-Test: in the body",
    ].join("\r\n");

    expect(getHeaderValue(rawRequest, "x-test")).toBeUndefined();
    expect(getHeaderValue("GET / HTTP/1.1\nX-Test: lf\n\n", "x-test")).toBe(
      "lf",
    );
  });
});

describe("adjustContentLength", () => {
  test("updates content-length to the body byte size", () => {
    const body = "hello🙂";
    const raw = [
      "HTTP/1.1 200 OK",
      "Content-Type: text/plain",
      "Content-Length: 0",
      "",
      body,
    ].join("\r\n");

    const adjusted = adjustContentLength(raw);
    const expectedLength = new TextEncoder().encode(body).length;

    expect(adjusted).toContain(`Content-Length: ${expectedLength}`);
  });

  test("preserves LF line endings inside the body", () => {
    const body =
      "<!doctype html>\n<html>\n<body>\nline1\nline2\n</body>\n</html>";
    const raw = ["HTTP/1.1 200 OK", "Content-Type: text/html", "", body].join(
      "\r\n",
    );

    const adjusted = adjustContentLength(raw);

    expect(adjusted.endsWith(body)).toBe(true);
    expect(adjusted).toContain(
      `Content-Length: ${new TextEncoder().encode(body).length}`,
    );
  });

  test("supports LF-delimited headers without rewriting the body", () => {
    const body = "hello\nworld";
    const raw = ["HTTP/1.1 200 OK", "Content-Type: text/plain", "", body].join(
      "\n",
    );

    const adjusted = adjustContentLength(raw);

    expect(adjusted.endsWith(body)).toBe(true);
    expect(adjusted).toContain(
      `Content-Length: ${new TextEncoder().encode(body).length}`,
    );
  });

  test("ignores a status line that looks like a Content-Length header", () => {
    expect(adjustContentLength("content-length: 1\r\n\r\nhello")).toBe(
      "content-length: 1\r\nContent-Length: 5\r\n\r\nhello",
    );
  });

  test("leaves responses that frame themselves without Content-Length", () => {
    for (const raw of [
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n",
      "HTTP/1.1 204 No Content\r\nX-A: b\r\n\r\n",
      "HTTP/1.1 304 Not Modified\r\n\r\n",
    ]) {
      expect(adjustContentLength(raw)).toBe(raw);
    }
    expect(adjustContentLength("HTTP/1.1 204 No Content\n\n")).toBe(
      "HTTP/1.1 204 No Content\r\n\r\n",
    );
    expect(adjustContentLength("HTTP/1.1 204 No Content\r\n\r\nbody")).toBe(
      "HTTP/1.1 204 No Content\r\nContent-Length: 4\r\n\r\nbody",
    );
  });

  test("strips conflicting Content-Length headers and preserves a single valid 304 length", () => {
    expect(
      adjustContentLength(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 99\r\n\r\n5\r\nhello\r\n0\r\n\r\n",
      ),
    ).toBe(
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n",
    );
    expect(
      adjustContentLength(
        "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n",
      ),
    ).toBe("HTTP/1.1 204 No Content\r\n\r\n");
    expect(
      adjustContentLength(
        "HTTP/1.1 304 Not Modified\r\nContent-Length: 42\r\n\r\n",
      ),
    ).toBe("HTTP/1.1 304 Not Modified\r\nContent-Length: 42\r\n\r\n");
    expect(
      adjustContentLength(
        "HTTP/1.1 304 Not Modified\r\nContent-Length: 10\r\nContent-Length: 20\r\n\r\n",
      ),
    ).toBe("HTTP/1.1 304 Not Modified\r\n\r\n");
    expect(
      adjustContentLength(
        "HTTP/1.1 200 OK\r\nContent-Length: 1\r\nX-A: b\r\nContent-Length: 2\r\n\r\nhello",
      ),
    ).toBe("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nX-A: b\r\n\r\nhello");
  });

  test("returns raw response unchanged if no body separator exists", () => {
    const raw = "HTTP/1.1 204 No Content\r\nContent-Length: 0";
    expect(adjustContentLength(raw)).toBe(raw);
  });
});

describe("addConnectionClose", () => {
  const close = (raw: string) =>
    new TextDecoder().decode(addConnectionClose(new TextEncoder().encode(raw)));

  test("appends a Connection header before the body", () => {
    expect(close("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi")).toBe(
      "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi",
    );
  });

  test("merges Connection options, strips keep-alive, and preserves other hop-by-hop tokens", () => {
    expect(
      close(
        "HTTP/1.1 200 OK\r\nconnection: keep-alive, X-Hop\r\nContent-Length: 4\r\nConnection: Upgrade, x-hop, Keep-Alive\r\n\r\nb\r\n\r\n",
      ),
    ).toBe(
      "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: X-Hop, Upgrade, close\r\n\r\nb\r\n\r\n",
    );
  });
});

describe("describeResponseFraming", () => {
  const framing = (raw: string) =>
    describeResponseFraming(adjustContentLength(raw));

  test("reuses well framed HTTP/1.1 responses", () => {
    expect(framing("HTTP/1.1 200 OK\r\nX-A: b\r\n\r\nhello")).toEqual({
      reusable: true,
      emptyBody: false,
      canSignalClose: true,
    });
    expect(framing("HTTP/1.1 304 Not Modified\r\n\r\n")).toMatchObject({
      reusable: true,
      emptyBody: true,
    });
    expect(
      framing("HTTP/1.1 304 Not Modified\r\nContent-Length: 42\r\n\r\n"),
    ).toMatchObject({
      reusable: true,
      emptyBody: true,
    });
  });

  test("closes after responses a client could frame differently", () => {
    for (const raw of [
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
      "HTTP/1.1 204 No Content\r\n\r\nbody",
      "HTTP/1.1 200 OK\r\nConnection: keep-alive, close\r\n\r\nbye",
    ]) {
      expect(framing(raw).reusable).toBe(false);
    }
    for (const raw of [
      "HTTP/1.1 304 Not Modified\r\nContent-Length: 10\r\nContent-Length: 20\r\n\r\n",
      "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n",
      "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\nhi",
    ]) {
      expect(describeResponseFraming(raw).reusable).toBe(false);
    }
    expect(
      framing("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nbye").canSignalClose,
    ).toBe(false);
  });

  test("leaves odd responses untouched", () => {
    for (const raw of [
      "HTTP/1.0 200 OK\r\n\r\nold",
      "HTTP/1.1 100 Continue\r\n\r\n",
      "HTTP/1.1 200 OK\r\nBad Header : x\r\n\r\nbody",
      "HTTP/1.1 200 OK\r\n folded\r\n\r\nbody",
      "HTTP/1.1 200 OK",
    ]) {
      expect(framing(raw)).toEqual({
        reusable: false,
        emptyBody: false,
        canSignalClose: false,
      });
    }
  });
});
