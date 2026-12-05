import { describe, expect, test } from "vitest";
import {
  InstanceRouteSchema,
  compareRouteDisplayOrder,
  findInstanceRoute,
  parseRequestTarget,
  type InstanceRoute,
} from "./routes";

const route = (path: string, method?: InstanceRoute["method"]) => ({
  path,
  raw: `${method ?? "ANY"} ${path}`,
  ...(method === undefined ? {} : { method }),
});

describe("findInstanceRoute", () => {
  const routes = [
    route("/*"),
    route("/api/*"),
    route("/api/users"),
    route("/api/users", "POST"),
    route("/*.js"),
  ];

  test.each([
    ["GET", "/api/users", "ANY /api/users"],
    ["POST", "/api/users", "POST /api/users"],
    ["HEAD", "/api/users", "ANY /api/users"],
    ["GET", "/api/orders", "ANY /api/*"],
    ["GET", "/app.js", "ANY /*.js"],
    ["GET", "/", "ANY /*"],
  ])("%s %s uses %s", (method, path, expected) => {
    expect(findInstanceRoute(routes, method, path)?.raw).toBe(expected);
  });

  test("lets GET routes answer HEAD but not other methods", () => {
    const getOnly = [route("/x", "GET")];
    expect(findInstanceRoute(getOnly, "HEAD", "/x")).toBeDefined();
    expect(findInstanceRoute(getOnly, "POST", "/x")).toBeUndefined();
  });

  test.each([
    ["/a*b*c", "/aXbYc", true],
    ["/a*b*c", "/abc", true],
    ["/a*b*c", "/acb", false],
    ["/*a", "/a", true],
    ["/x*x", "/x", false],
    ["/x*x", "/xx", true],
    ["/**", "/", true],
  ])("matches %s against %s: %s", (pattern, path, matches) => {
    expect(findInstanceRoute([route(pattern)], "GET", path) !== undefined).toBe(
      matches,
    );
  });

  test("matches many wildcards against a long path quickly", () => {
    const started = Date.now();
    expect(
      findInstanceRoute(
        [route(`/${"*a".repeat(200)}b`)],
        "GET",
        `/${"a".repeat(8_000)}`,
      ),
    ).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(100);
  });

  test("keeps the first of equally specific routes", () => {
    const routes = [route("/a*"), route("/*a")];
    expect(findInstanceRoute(routes, "GET", "/aa")?.path).toBe("/a*");
  });

  test("counts Unicode code points for wildcard specificity", () => {
    const routes = [route("/🌀*"), route("/*ab")];
    expect(findInstanceRoute(routes, "GET", "/🌀ab")?.path).toBe("/*ab");
  });

  test("treats regex characters in paths literally", () => {
    expect(findInstanceRoute([route("/a.b")], "GET", "/aXb")).toBeUndefined();
    expect(findInstanceRoute([route("/a.b")], "GET", "/a.b")).toBeDefined();
  });
});

describe("parseRequestTarget", () => {
  test.each([
    ["GET /cb?x=1 HTTP/1.1\r\nHost: a", "GET", "/cb"],
    ["POST http://h.example/p/q#f HTTP/1.1", "POST", "/p/q"],
    ["GET http://h.example?x=/y HTTP/1.1", "GET", "/"],
    ["GET / HTTP/1.1", "GET", "/"],
  ])("parses %j", (raw, method, path) => {
    expect(parseRequestTarget(raw)).toEqual({ method, path });
  });
});

describe("InstanceRouteSchema", () => {
  test.each(["api", "/a b", "/a?x=1", "/a#x"])("rejects path %j", (path) => {
    expect(
      InstanceRouteSchema.safeParse({ path, raw: "HTTP/1.1 200 OK\r\n\r\n" })
        .success,
    ).toBe(false);
  });
});

describe("compareRouteDisplayOrder", () => {
  test("orders exact by path, then wildcards by literal length, then path and method", () => {
    const routes = [
      route("/*.js"),
      route("/api/*"),
      route("/login"),
      route("/graphql"),
      route("/api/v1/*"),
      route("/graphql", "POST"),
      route("/graphql", "GET"),
      route("/b*"),
      route("/a*"),
    ];
    expect(
      [...routes]
        .sort(compareRouteDisplayOrder)
        .map(({ method, path }) => `${method ?? "ANY"} ${path}`),
    ).toEqual([
      "GET /graphql",
      "POST /graphql",
      "ANY /graphql",
      "ANY /login",
      "ANY /api/v1/*",
      "ANY /api/*",
      "ANY /*.js",
      "ANY /a*",
      "ANY /b*",
    ]);
  });

  test("treats identical routes as equal", () => {
    expect(
      compareRouteDisplayOrder(route("/a", "GET"), route("/a", "GET")),
    ).toBe(0);
  });
});
