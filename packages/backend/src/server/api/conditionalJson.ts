import { createHash } from "node:crypto";

const matchesEtag = (ifNoneMatch: string | null, etag: string) =>
  (ifNoneMatch ?? "")
    .split(",")
    .map((candidate) => candidate.trim().replace(/^W\//, ""))
    .some((candidate) => candidate === "*" || `W/${candidate}` === etag);

// Lists the dashboard polls rarely change, so the browser cache revalidates
// them and gets an empty 304. The ETag is weak because Caddy's encode would
// rewrite a strong one per content encoding.
export const conditionalJson = (request: Request, value: unknown): Response => {
  const body = JSON.stringify(value);
  const etag = `W/"${createHash("sha256").update(body).digest("base64url")}"`;
  const headers = {
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: "Authorization, Cookie",
  };
  if (matchesEtag(request.headers.get("if-none-match"), etag)) {
    return new Response(undefined, { status: 304, headers });
  }
  return new Response(body, {
    headers: { ...headers, "Content-Type": "application/json" },
  });
};
