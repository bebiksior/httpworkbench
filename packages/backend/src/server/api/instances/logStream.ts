import { Elysia, status } from "elysia";
import { GUEST_OWNER_ID } from "shared";
import { z } from "zod";
import { getInstanceAccessMetadata } from "../../../storage";
import {
  apiKeyMissingScope,
  enforceApiKeyRateLimit,
  readSessionCookie,
  resolveOptionalAccess,
} from "../../auth";
import {
  authenticateGuestInstance,
  readGuestWebSocketProtocol,
} from "../../auth/guestAccess";
import {
  canReadInstance,
  canStreamInstance,
  type LogStreamViewer,
} from "../../instances/access";
import {
  subscribeToLogStream,
  unsubscribeFromLogStream,
} from "../../instances/logStream";
import { createBoundedProtocolRateLimiter } from "../../rateLimit/boundedProtocol";
import { isAllowedBrowserOrigin } from "../../auth/browserOrigin";

const guestStreamRateLimiter = createBoundedProtocolRateLimiter({
  maxRequests: 60,
  windowMs: 60_000,
  maxEntries: 10_000,
});

// Authorization lives in resolve because Elysia runs a WebSocket route's
// beforeHandle twice. Access can be revoked while the upgrade is in flight,
// after which closeLogStreams finds nothing to close, so open() checks again.
export const instanceLogStreamRoutes = new Elysia({
  name: "routes/instance-log-stream",
})
  .guard({ params: z.object({ id: z.string() }) })
  .resolve(async ({ params, request, set, cookie }) => {
    if (!isAllowedBrowserOrigin(request)) {
      return status(403, { error: "Invalid origin" });
    }
    const instance = getInstanceAccessMetadata(params.id);
    if (instance === undefined) {
      return status(404, { error: "Not found" });
    }
    if (instance.ownerId === GUEST_OWNER_ID) {
      const clientKey = request.headers.get("x-internal-real-ip") ?? "unknown";
      if (!guestStreamRateLimiter.check(clientKey, Date.now())) {
        return status(429, { error: "Guest stream rate limit exceeded" });
      }
      const guestProtocol = readGuestWebSocketProtocol(request);
      if (
        guestProtocol === undefined ||
        !(await authenticateGuestInstance(instance, guestProtocol.token))
      ) {
        return status(404, { error: "Not found" });
      }
      set.headers["Sec-WebSocket-Protocol"] = guestProtocol.protocol;
      const viewer: LogStreamViewer = {
        kind: "guest",
        instanceCreatedAt: instance.createdAt,
      };
      return { viewer };
    }
    const access = await resolveOptionalAccess(
      request,
      readSessionCookie(cookie),
    );
    if (!canReadInstance({ instance, user: access?.user })) {
      return status(404, { error: "Not found" });
    }
    if (!enforceApiKeyRateLimit(access)) {
      return status(429, { error: "Rate limit exceeded" });
    }
    const viewer: LogStreamViewer = {
      kind: "account",
      user: access?.user,
      mayStreamPrivate: !apiKeyMissingScope(access, "logs:stream"),
    };
    if (!canStreamInstance(instance, viewer)) {
      set.headers["WWW-Authenticate"] =
        'Bearer error="insufficient_scope", scope="logs:stream"';
      return status(403, { error: "Missing required scope: logs:stream" });
    }
    return { viewer };
  })
  .ws("/api/instances/:id/stream", {
    open(ws) {
      const instance = getInstanceAccessMetadata(ws.data.params.id);
      if (
        instance === undefined ||
        !canStreamInstance(instance, ws.data.viewer)
      ) {
        ws.close(1008, "Instance access changed");
        return;
      }
      subscribeToLogStream(ws.data.params.id, ws.raw);
    },
    message(ws, message) {
      if (message === "ping") {
        ws.send("pong");
      }
    },
    close(ws) {
      unsubscribeFromLogStream(ws.data.params.id, ws.raw);
    },
  });
