import { z } from "zod";
import { INSTANCE_RAW_LIMIT_BYTES } from "./constants";

export const ROUTE_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
] as const;

export const MAX_INSTANCE_ROUTES = 50;

export const RouteMethodSchema = z.enum(ROUTE_METHODS);

export type RouteMethod = z.infer<typeof RouteMethodSchema>;

export const RoutePathSchema = z
  .string()
  .min(1, "Required")
  .max(512, "Too long")
  .regex(/^\//, "Must start with /")
  .regex(/^[^\s?#]*$/, "No spaces, ? or #");

export const InstanceRouteSchema = z.object({
  method: RouteMethodSchema.optional().describe(
    "Only match this method. Omit to match any method. GET also matches HEAD.",
  ),
  path: RoutePathSchema.describe(
    "Request path to match exactly, without query string, so /login does not match /login/. Use * as a wildcard, e.g. /api/* or /*.js.",
  ),
  raw: z
    .string()
    .max(INSTANCE_RAW_LIMIT_BYTES)
    .describe(
      "Complete raw HTTP response served for this path: status line, headers, blank line, and body.",
    ),
});

export type InstanceRoute = z.infer<typeof InstanceRouteSchema>;

export const routeLabel = (route: Pick<InstanceRoute, "method" | "path">) =>
  route.method === undefined ? route.path : `${route.method} ${route.path}`;

export const routeKey = (route: Pick<InstanceRoute, "method" | "path">) =>
  `${route.method ?? "*"} ${route.path}`;

// Segment matching instead of a RegExp: a pattern like /*a*a*a*b compiles to
// a backtracking expression that takes exponential time on a long path.
const wildcardMatches = (pattern: string, path: string) => {
  const parts = pattern.split("*");
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  const end = path.length - last.length;
  if (end < first.length || !path.startsWith(first) || !path.endsWith(last)) {
    return false;
  }
  let position = first.length;
  for (let index = 1; index < parts.length - 1; index += 1) {
    const part = parts[index] ?? "";
    const found = path.indexOf(part, position);
    if (found === -1 || found + part.length > end) {
      return false;
    }
    position = found + part.length;
  }
  return true;
};

const routePathMatches = (pattern: string, path: string) =>
  pattern.includes("*") ? wildcardMatches(pattern, path) : pattern === path;

const routeMethodMatches = (
  routeMethod: RouteMethod | undefined,
  method: string,
) =>
  routeMethod === undefined ||
  routeMethod === method ||
  (routeMethod === "GET" && method === "HEAD");

const literalLength = (path: string) =>
  [...path].filter((character) => character !== "*").length;

export const compareRouteDisplayOrder = (
  a: Pick<InstanceRoute, "method" | "path">,
  b: Pick<InstanceRoute, "method" | "path">,
) => {
  const wildA = a.path.includes("*");
  const wildB = b.path.includes("*");
  if (wildA !== wildB) {
    return wildA ? 1 : -1;
  }
  if (wildA) {
    const difference = literalLength(b.path) - literalLength(a.path);
    if (difference !== 0) {
      return difference;
    }
  }
  return (
    a.path.localeCompare(b.path) ||
    Number(a.method === undefined) - Number(b.method === undefined) ||
    (a.method ?? "").localeCompare(b.method ?? "")
  );
};

const methodRank = (route: InstanceRoute, method: string) =>
  route.method === method ? 2 : route.method === undefined ? 0 : 1;

const isMoreSpecific = (
  route: InstanceRoute,
  than: InstanceRoute,
  method: string,
) => {
  const exact = !route.path.includes("*");
  if (exact !== !than.path.includes("*")) {
    return exact;
  }
  const length = literalLength(route.path);
  const thanLength = literalLength(than.path);
  if (length !== thanLength) {
    return length > thanLength;
  }
  return methodRank(route, method) > methodRank(than, method);
};

export const findInstanceRoute = <T extends InstanceRoute>(
  routes: readonly T[],
  method: string,
  path: string,
): T | undefined => {
  let best: T | undefined;
  for (const route of routes) {
    if (
      routeMethodMatches(route.method, method) &&
      routePathMatches(route.path, path) &&
      (best === undefined || isMoreSpecific(route, best, method))
    ) {
      best = route;
    }
  }
  return best;
};

export const parseRequestTarget = (
  rawRequest: string,
): { method: string; path: string } | undefined => {
  const lineEnd = rawRequest.search(/\r?\n/);
  const requestLine =
    lineEnd === -1 ? rawRequest : rawRequest.slice(0, lineEnd);
  const [method, target] = requestLine.split(" ");
  if (method === undefined || method === "" || target === undefined) {
    return undefined;
  }
  let path = target;
  if (/^https?:\/\//i.test(target)) {
    const authorityStart = target.indexOf("//") + 2;
    const authorityLength = target.slice(authorityStart).search(/[/?#]/);
    const rest =
      authorityLength === -1
        ? ""
        : target.slice(authorityStart + authorityLength);
    path = rest.startsWith("/") ? rest : `/${rest}`;
  }
  const queryStart = path.search(/[?#]/);
  return {
    method,
    path: queryStart === -1 ? path : path.slice(0, queryStart),
  };
};
