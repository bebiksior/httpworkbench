import type { RouteLocationRaw } from "vue-router";
import { isAbsent } from "@/utils/types";

export const buildExitRoute = (
  instanceId: string | undefined,
): RouteLocationRaw => {
  if (isAbsent(instanceId) || instanceId === "") {
    return "/";
  }
  return { name: "instanceDetail", params: { id: instanceId } };
};
