import {
  GUEST_INSTANCE_TTL_MS,
  GUEST_MAX_ACTIVE_INSTANCES,
  GUEST_OWNER_ID,
  type Instance,
} from "shared";
import {
  deleteInstance,
  mutateInstance,
  reserveGuestInstance,
} from "../../storage";
import { issueGuestManagementToken } from "../auth/guestAccess";
import { generateUniqueEntityId } from "../entityId";
import { checkInstanceOwner } from "./service";
import {
  fail,
  validateGuestRaw,
  type InstanceServiceResult,
} from "./validation";

export const createGuestInstance = async (
  raw: string,
): Promise<InstanceServiceResult<{ instance: Instance; token: string }>> => {
  const validatedRaw = validateGuestRaw(raw);
  if (!validatedRaw.ok) {
    return validatedRaw;
  }

  const now = Date.now();
  const expiresAt = now + GUEST_INSTANCE_TTL_MS;
  const instance = reserveGuestInstance({
    createdAt: now,
    expiresAt,
    raw: validatedRaw.value,
    maxActive: GUEST_MAX_ACTIVE_INSTANCES,
    generateId: generateUniqueEntityId,
  });
  if (instance === undefined) {
    return fail("instance_limit", "Guest instance limit reached", 503);
  }

  try {
    const token = await issueGuestManagementToken(
      { id: instance.id, createdAt: instance.createdAt },
      expiresAt,
    );
    return {
      ok: true,
      value: { instance, token },
    };
  } catch (error) {
    deleteInstance(instance.id);
    throw error;
  }
};

export const replaceGuestInstance = (
  instanceId: string,
  raw: string,
): InstanceServiceResult<Instance> =>
  mutateInstance<InstanceServiceResult<Instance>>(instanceId, (current) => {
    const owned = checkInstanceOwner(current, GUEST_OWNER_ID);
    if (!owned.ok) {
      return { result: owned };
    }
    const validatedRaw = validateGuestRaw(raw);
    if (!validatedRaw.ok) {
      return { result: validatedRaw };
    }
    const next: Instance = {
      ...owned.value,
      raw: validatedRaw.value,
      webhookIds: [],
    };
    return { next, result: { ok: true, value: next } };
  });
