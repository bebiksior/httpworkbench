import type { Log } from "shared";
import type { AddLogOutcome } from "../../storage";

export type LogRecorder = {
  addLog: (log: Log) => Log | AddLogOutcome | Promise<Log | AddLogOutcome>;
  broadcastLog: (log: Log) => void;
};

export const recordLog = async (deps: LogRecorder, log: Log) => {
  const outcome = await deps.addLog(log);
  if (!("tombstoned" in outcome) || !outcome.tombstoned) {
    deps.broadcastLog(log);
  }
};
