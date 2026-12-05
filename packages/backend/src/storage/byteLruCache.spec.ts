import { describe, expect, test } from "bun:test";
import { createByteLruCache } from "./byteLruCache";

describe("createByteLruCache", () => {
  test("evicts the least recently used entries once over budget", () => {
    const cache = createByteLruCache<string, string>(10);
    cache.set("a", "A", 4);
    cache.set("b", "B", 4);
    expect(cache.get("a")).toBe("A");

    cache.set("c", "C", 4);

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("A");
    expect(cache.get("c")).toBe("C");
    expect(cache.bytes()).toBe(8);
  });

  test("replaces an existing key and keeps the byte count exact", () => {
    const cache = createByteLruCache<string, string>(10);
    cache.set("a", "old", 6);
    cache.set("a", "new", 3);

    expect(cache.get("a")).toBe("new");
    expect(cache.bytes()).toBe(3);
  });

  test("never stores an entry larger than the budget and drops its stale value", () => {
    const cache = createByteLruCache<string, string>(10);
    cache.set("a", "small", 2);
    cache.set("b", "kept", 2);
    cache.set("a", "huge", 11);

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe("kept");
    expect(cache.bytes()).toBe(2);
  });

  test("deletes and clears entries", () => {
    const cache = createByteLruCache<string, string>(10);
    cache.set("a", "A", 3);
    cache.set("b", "B", 3);

    cache.delete("a");
    expect(cache.get("a")).toBeUndefined();
    expect(cache.bytes()).toBe(3);

    cache.clear();
    expect(cache.get("b")).toBeUndefined();
    expect(cache.bytes()).toBe(0);
  });
});
