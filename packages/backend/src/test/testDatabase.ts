import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, initDb } from "../storage/db";

export const removeTestDatabase = (dataDir: string) => {
  closeDb();
  rmSync(dataDir, { recursive: true, force: true });
};

export const createTestDatabase = (prefix: string) => {
  const dataDir = mkdtempSync(join(tmpdir(), `httpworkbench-${prefix}-`));
  const result = initDb({ dataDir, reset: true });
  if (result.kind === "error") {
    removeTestDatabase(dataDir);
    throw result.error;
  }
  return dataDir;
};
