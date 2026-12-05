import {
  InstanceDetailResponseSchema,
  LogTypeSchema,
  RecentLogsPageResponseSchema,
  type Instance,
  type LogType,
  type RecentLogsPageResponse,
} from "shared";
import { z } from "zod";
import {
  getRecentLogsForInstancePage,
  type LogsPageCursor,
} from "../../../storage";
import {
  MAX_LOG_LIMIT,
  clampLogLimit,
  decodeLogsCursor,
  encodeLogsCursor,
} from "../../pagination/logPagination";
import { fail, type ServiceResult } from "../../serviceResult";

const INSTANCE_DETAIL_LOG_LIMIT = 100;

export const RecentLogsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_LOG_LIMIT).optional(),
  cursor: z.string().max(256).optional(),
  type: LogTypeSchema.optional(),
});

const loadRecentLogs = (input: {
  instanceId: string;
  limit: number;
  before?: LogsPageCursor;
  type?: LogType;
}) => {
  const page = getRecentLogsForInstancePage(input);
  return {
    logs: page.logs,
    olderLogsCursor:
      page.olderCursor === undefined
        ? undefined
        : encodeLogsCursor(page.olderCursor),
  };
};

export const readRecentLogs = (
  instanceId: string,
  query: z.infer<typeof RecentLogsQuerySchema>,
): ServiceResult<RecentLogsPageResponse> => {
  const before =
    query.cursor === undefined ? undefined : decodeLogsCursor(query.cursor);
  if (query.cursor !== undefined && before === undefined) {
    return fail("Invalid cursor", 400);
  }

  const page = loadRecentLogs({
    instanceId,
    limit: clampLogLimit(query.limit),
    before,
    type: query.type,
  });
  return { ok: true, value: RecentLogsPageResponseSchema.parse(page) };
};

export const readInstanceDetail = (instance: Instance, includeLogs = true) => {
  const page = includeLogs
    ? loadRecentLogs({
        instanceId: instance.id,
        limit: INSTANCE_DETAIL_LOG_LIMIT,
      })
    : { logs: [], olderLogsCursor: undefined };
  return InstanceDetailResponseSchema.parse({ instance, ...page });
};
