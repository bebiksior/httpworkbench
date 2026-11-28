import { instancePolicies } from "../../config";
import {
  removeExpiredInstances,
  removeExpiredMailboxes,
  removeUnusedApiKeyInstances,
} from "../../storage";
import { closeLogStreams } from "./logStream";

export const instanceMaintenanceIntervalMs = 10 * 60 * 1000;

export const runInstanceMaintenance = (now: number) => {
  const expired = removeExpiredInstances(now);
  removeExpiredMailboxes(now);
  const unused =
    instancePolicies.reapUnusedAfterMs === undefined
      ? []
      : removeUnusedApiKeyInstances(now - instancePolicies.reapUnusedAfterMs);
  for (const id of [...expired, ...unused]) {
    closeLogStreams(id);
  }
  return { expired, unused };
};
