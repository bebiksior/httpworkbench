import { status } from "elysia";
import { GUEST_OWNER_ID, type ApiKeyScope } from "shared";
import type { InstanceAccessMetadata } from "../../../storage";
import {
  apiKeyMissingScope,
  enforceApiKeyRateLimit,
  insufficientScopeResponse,
  readSessionCookie,
  resolveOptionalAccess,
  type CookieJar,
} from "../../auth";
import { canReadInstance } from "../../instances/access";

export const resolveReadableInstance = async <T extends InstanceAccessMetadata>(
  instance: T | undefined,
  request: Request,
  cookie: CookieJar,
  scope: ApiKeyScope,
) => {
  if (instance === undefined || instance.ownerId === GUEST_OWNER_ID) {
    return { ok: false as const, error: status(404, { error: "Not found" }) };
  }
  const access = await resolveOptionalAccess(
    request,
    readSessionCookie(cookie),
  );
  if (!canReadInstance({ instance, user: access?.user })) {
    return { ok: false as const, error: status(404, { error: "Not found" }) };
  }
  if (!enforceApiKeyRateLimit(access)) {
    return {
      ok: false as const,
      error: status(429, { error: "Rate limit exceeded" }),
    };
  }
  if (!instance.public && apiKeyMissingScope(access, scope)) {
    return { ok: false as const, error: insufficientScopeResponse(scope) };
  }
  return { ok: true as const, instance, access };
};
