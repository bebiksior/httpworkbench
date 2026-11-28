import { status } from "elysia";
import {
  apiKeyMissingScope,
  enforceApiKeyRateLimit,
  insufficientScopeResponse,
  readSessionCookie,
  resolveOptionalAccess,
} from "../auth";
import {
  getReadableMailbox,
  type MailboxServiceError,
  type MailboxServiceResult,
} from "../mailboxes";

export const errorResponse = (error: MailboxServiceError) =>
  status(error.status, { error: error.message });

export const respond = <T>(
  result: MailboxServiceResult<T>,
  created = false,
) => {
  if (!result.ok) {
    return errorResponse(result.error);
  }
  return created ? status(201, result.value) : result.value;
};

type CookieJar = Parameters<typeof readSessionCookie>[0];

export const loadReadableMailbox = async (
  id: string,
  request: Request,
  cookie: CookieJar,
) => {
  const access = await resolveOptionalAccess(
    request,
    readSessionCookie(cookie),
  );
  const result = getReadableMailbox(id, access?.user.id);
  if (!result.ok) {
    return { ok: false as const, res: errorResponse(result.error) };
  }
  if (!enforceApiKeyRateLimit(access)) {
    return {
      ok: false as const,
      res: status(429, { error: "Rate limit exceeded" }),
    };
  }
  if (!result.value.public && apiKeyMissingScope(access, "mailboxes:read")) {
    return {
      ok: false as const,
      res: insufficientScopeResponse("mailboxes:read"),
    };
  }
  return { ok: true as const, mailbox: result.value };
};

export const publicReadNote =
  "Public mailboxes can be read by anyone with the ID, without authentication.";
