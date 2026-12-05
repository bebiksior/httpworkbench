export const createByteLruCache = <K, V>(maxBytes: number) => {
  const entries = new Map<K, { value: V; size: number }>();
  let totalBytes = 0;

  const remove = (key: K) => {
    const entry = entries.get(key);
    if (entry !== undefined) {
      entries.delete(key);
      totalBytes -= entry.size;
    }
  };

  return {
    get: (key: K): V | undefined => {
      const entry = entries.get(key);
      if (entry === undefined) {
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set: (key: K, value: V, size: number): void => {
      remove(key);
      if (size > maxBytes) {
        return;
      }
      for (const [oldestKey] of entries) {
        if (totalBytes + size <= maxBytes) {
          break;
        }
        remove(oldestKey);
      }
      entries.set(key, { value, size });
      totalBytes += size;
    },
    delete: remove,
    clear: () => {
      entries.clear();
      totalBytes = 0;
    },
    bytes: () => totalBytes,
  };
};
