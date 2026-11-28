import {
  GUEST_INSTANCE_TTL_MS,
  GUEST_MAX_ACTIVE_INSTANCES,
  GUEST_OWNER_ID,
  type Instance,
} from "shared";
import {
  addGuestInstance,
  countActiveInstancesByOwner,
  updateInstance,
} from "../../storage";
import { issueGuestManagementToken } from "../guestAccess";
import { generateInstanceID } from "../utils";
import { getOwnedInstance } from "./service";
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
  if (
    countActiveInstancesByOwner(GUEST_OWNER_ID) >= GUEST_MAX_ACTIVE_INSTANCES
  ) {
    return fail("instance_limit", "Guest instance limit reached", 503);
  }

  const now = Date.now();
  const expiresAt = now + GUEST_INSTANCE_TTL_MS;
  const instanceId = generateInstanceID();
  const token = await issueGuestManagementToken(
    { id: instanceId, createdAt: now },
    expiresAt,
  );
  const instance = addGuestInstance({
    id: instanceId,
    ownerId: GUEST_OWNER_ID,
    createdAt: now,
    expiresAt,
    webhookIds: [],
    public: false,
    locked: false,
    raw: validatedRaw.value,
  });
  return {
    ok: true,
    value: { instance, token },
  };
};

export const replaceGuestInstance = (
  instanceId: string,
  raw: string,
): InstanceServiceResult<Instance> => {
  const owned = getOwnedInstance(instanceId, GUEST_OWNER_ID);
  if (!owned.ok) {
    return owned;
  }
  const validatedRaw = validateGuestRaw(raw);
  if (!validatedRaw.ok) {
    return validatedRaw;
  }
  const updated = updateInstance(instanceId, (instance) => ({
    ...instance,
    raw: validatedRaw.value,
    webhookIds: [],
  }));
  return updated === undefined
    ? fail("not_found", "Not found", 404)
    : { ok: true, value: updated };
};
