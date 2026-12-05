import { Elysia } from "elysia";
import {
  CreateMailboxSchema,
  ExtendMailboxSchema,
  SetMailboxLockedSchema,
  SetMailboxPublicSchema,
  UpdateMailboxSchema,
} from "shared";
import { instancePolicies, smtpConfig } from "../../../config";
import { authPlugin } from "../../auth";
import { conditionalJson } from "../conditionalJson";
import {
  createMailbox,
  deleteOwnedMailbox,
  extendOwnedMailbox,
  listOwnedMailboxes,
  setOwnedMailboxLocked,
  setOwnedMailboxPublic,
  updateOwnedMailbox,
} from "../../mailboxes";
import { loadReadableMailbox, publicReadNote } from "./access";
import { errorResponse, respond } from "../serviceResponse";
import { mailMessagesRoutes } from "./messages";

const routes = new Elysia({ name: "routes/mailboxes" })
  .use(authPlugin)
  .get(
    "/api/mailboxes",
    ({ request, user }) =>
      conditionalJson(request, listOwnedMailboxes(user.id)),
    {
      scope: "mailboxes:read",
      detail: {
        tags: ["Mailboxes"],
        summary: "List mailboxes",
        description: "List the key user's mailboxes, newest first.",
      },
    },
  )
  .post(
    "/api/mailboxes",
    ({ body, user }) =>
      respond(
        createMailbox({
          ownerId: user.id,
          localPart: body.localPart,
          label: body.label,
        }),
        true,
      ),
    {
      scope: "mailboxes:write",
      body: CreateMailboxSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Create a mailbox",
        description:
          "Create a temporary mailbox. Mail to any address at its host is delivered to it.",
      },
    },
  )
  .get(
    "/api/mailboxes/:id",
    async ({ params, request, cookie }) => {
      const loaded = await loadReadableMailbox(params.id, request, cookie);
      return loaded.ok ? loaded.mailbox : loaded.res;
    },
    {
      detail: {
        tags: ["Mailboxes"],
        summary: "Get a mailbox",
        description: publicReadNote,
      },
    },
  )
  .patch(
    "/api/mailboxes/:id",
    ({ params, body, user }) =>
      respond(updateOwnedMailbox(params.id, user.id, body)),
    {
      scope: "mailboxes:write",
      body: UpdateMailboxSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Update a mailbox",
        description:
          "Change the sending address or label. An empty label clears it.",
      },
    },
  )
  .delete(
    "/api/mailboxes/:id",
    ({ params, user }) => {
      const deleted = deleteOwnedMailbox(params.id, user.id);
      return deleted.ok ? { message: "Deleted" } : errorResponse(deleted.error);
    },
    {
      scope: "mailboxes:write",
      detail: {
        tags: ["Mailboxes"],
        summary: "Delete a mailbox",
        description:
          "Delete an unlocked mailbox and all of its messages. Locked mailboxes return 409.",
      },
    },
  )
  .post(
    "/api/mailboxes/:id/extend",
    ({ params, body, user }) =>
      respond(
        extendOwnedMailbox(params.id, user.id, { forever: body?.forever }),
      ),
    {
      scope: "mailboxes:write",
      body: ExtendMailboxSchema.optional(),
      detail: {
        tags: ["Mailboxes"],
        summary: "Extend mailbox expiration",
        description: instancePolicies.isHosted
          ? "Extend an expiring mailbox to the maximum lifetime from now."
          : "Extend an expiring mailbox to the maximum lifetime from now, or remove its expiration with forever=true.",
      },
    },
  )
  .post(
    "/api/mailboxes/:id/lock",
    ({ params, body, user }) =>
      respond(setOwnedMailboxLocked(params.id, user.id, body.locked)),
    {
      scope: "mailboxes:write",
      body: SetMailboxLockedSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Lock or unlock a mailbox",
        description:
          "Locked mailboxes cannot be deleted. Locking an expiring mailbox extends it to the maximum lifetime. It does not block other changes.",
      },
    },
  )
  .post(
    "/api/mailboxes/:id/public",
    ({ params, body, user }) =>
      respond(setOwnedMailboxPublic(params.id, user.id, body.public)),
    {
      scope: "mailboxes:write",
      body: SetMailboxPublicSchema,
      detail: {
        tags: ["Mailboxes"],
        summary: "Set mailbox visibility",
        description:
          "Anyone with the ID can read a public mailbox and its messages, read-only. Only the owner can change, send from or delete it.",
      },
    },
  )
  .use(mailMessagesRoutes);

export const mailboxesRoutes = smtpConfig.smtpEnabled
  ? routes
  : new Elysia({ name: "routes/mailboxes" });
