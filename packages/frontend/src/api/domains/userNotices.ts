import {
  UserNoticesListResponseSchema,
  type AcknowledgeUserNoticesInput,
} from "shared";
import { apiClient } from "../client";
import { parseResponse } from "../parseResponse";
import { apiPaths } from "../paths";

export const userNoticesApi = {
  getPending: async () => {
    const data = await apiClient.get<unknown>(apiPaths.userNotices);
    return parseResponse(UserNoticesListResponseSchema, data, "user notices")
      .notices;
  },
  acknowledge: async (ids: string[]): Promise<void> => {
    const body: AcknowledgeUserNoticesInput = { ids };
    await apiClient.post<unknown>(apiPaths.userNoticesAck, body);
  },
};
