import { z } from "zod";
import type { LogsPageCursor } from "../../storage";
import { createCursorCodec } from "./cursor";

const DEFAULT_LOG_LIMIT = 50;
export const MAX_LOG_LIMIT = 500;

export const clampLogLimit = (limit?: number): number => {
  return Math.min(Math.max(limit ?? DEFAULT_LOG_LIMIT, 1), MAX_LOG_LIMIT);
};

const logsCursorCodec = createCursorCodec<LogsPageCursor>(
  z.object({ seq: z.number().int().min(0) }),
);

export const encodeLogsCursor = logsCursorCodec.encode;
export const decodeLogsCursor = logsCursorCodec.decode;
