import { defineStore } from "pinia";
import { GUEST_INSTANCE_TTL_MS } from "shared";
import { computed, ref } from "vue";
import {
  parseGuestInstanceRecords,
  pruneExpiredGuestInstanceRecords,
  type GuestInstanceRecord,
  upsertGuestInstanceRecord,
} from "./guestInstances.utils";

const STORAGE_KEY = "httpworkbench_guest_instances";

const readRecords = (): GuestInstanceRecord[] => {
  try {
    return parseGuestInstanceRecords(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
};

const persistRecords = (records: GuestInstanceRecord[]) => {
  try {
    if (records.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    }
  } catch {}
};

const pruneExpired = (records: GuestInstanceRecord[]) => {
  return pruneExpiredGuestInstanceRecords(
    records,
    Date.now(),
    GUEST_INSTANCE_TTL_MS,
  );
};

export const useGuestInstancesStore = defineStore("guestInstances", () => {
  const records = ref<GuestInstanceRecord[]>(pruneExpired(readRecords()));

  const setRecords = (next: GuestInstanceRecord[]) => {
    const cleaned = pruneExpired(next);
    records.value = cleaned;
    persistRecords(cleaned);
  };

  const cleanupExpired = () => {
    setRecords(records.value);
  };

  const trackInstance = (id: string, token: string) => {
    setRecords(upsertGuestInstanceRecord(records.value, id, token, Date.now()));
  };

  const getToken = (id: string) =>
    records.value.find((record) => record.id === id)?.token;

  const forgetInstances = (ids: string[]) => {
    if (ids.length === 0) return;
    const removed = new Set(ids);
    setRecords(records.value.filter((record) => !removed.has(record.id)));
  };

  const reset = () => {
    setRecords([]);
  };

  return {
    records: computed(() => records.value),
    ids: computed(() => records.value.map((record) => record.id)),
    getToken,
    trackInstance,
    forgetInstances,
    cleanupExpired,
    reset,
  };
});
