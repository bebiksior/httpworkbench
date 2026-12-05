import { Elysia, status } from "elysia";
import { AcknowledgeUserNoticesSchema } from "shared";
import {
  acknowledgeUserNotices,
  acknowledgeUserNotice,
  getPendingNoticesForUser,
} from "../../../storage";
import { authPlugin } from "../../auth";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

const structuredJsonMediaTypePattern =
  /^[a-z0-9][a-z0-9!#$&^_.-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*\+json$/;

const isJsonMediaType = (contentType: string | null) => {
  if (contentType === null) {
    return false;
  }
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return (
    mediaType === "application/json" ||
    structuredJsonMediaTypePattern.test(mediaType)
  );
};

export const userRoutes = new Elysia({ name: "routes/user" })
  .use(authPlugin)
  .guard({ detail: { hide: true } })
  .get("/api/user", ({ user }) => user, { session: true })
  .get(
    "/api/user/notices",
    ({ user }) => ({ notices: getPendingNoticesForUser(user.id) }),
    { session: true },
  )
  .post(
    "/api/user/notices/ack",
    async ({ request, user }) => {
      const rawBytes = new Uint8Array(await request.arrayBuffer());
      if (rawBytes.byteLength === 0) {
        return { acknowledged: acknowledgeUserNotices(user.id) };
      }
      if (!isJsonMediaType(request.headers.get("content-type"))) {
        return status(415, { error: "Unsupported media type" });
      }
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(utf8Decoder.decode(rawBytes));
      } catch {
        return status(400, { error: "Invalid JSON" });
      }
      const parsed = AcknowledgeUserNoticesSchema.safeParse(rawJson);
      if (!parsed.success) {
        return status(422, { error: "Invalid body" });
      }
      return {
        acknowledged: acknowledgeUserNotices(user.id, parsed.data.ids),
      };
    },
    { session: true, parse: "none" },
  )
  .post(
    "/api/user/notices/:id/ack",
    ({ params, user }) => {
      const updated = acknowledgeUserNotice(params.id, user.id);
      if (updated === undefined) {
        return status(404, { error: "Not found" });
      }
      return updated;
    },
    { session: true },
  );
