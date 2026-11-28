import { status } from "elysia";
import type { ServiceError, ServiceResult } from "../serviceResult";

export const errorResponse = (error: ServiceError) =>
  status(error.status, { error: error.message });

export const respond = <T>(result: ServiceResult<T>, created = false) => {
  if (!result.ok) {
    return errorResponse(result.error);
  }
  return created ? status(201, result.value) : result.value;
};
