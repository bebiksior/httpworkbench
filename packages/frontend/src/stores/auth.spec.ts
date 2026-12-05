import { createPinia, setActivePinia } from "pinia";
import type { User } from "shared";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { apiClient } from "@/api/client";
import { listQueryMemory } from "@/utils/listQueryMemory";
import { useAuthStore } from "./auth";

const user = (id: string): User => ({ id, googleId: null, createdAt: 1 });

type Route = Parameters<typeof listQueryMemory.remember>[0];

const route = (name: string, query: Record<string, string> = {}) =>
  ({
    name,
    query,
    hash: "",
    meta: { remembersQuery: true },
  }) as unknown as Route;

const homeRoute = (query: Record<string, string>) => route("home", query);

const restoredHome = () =>
  listQueryMemory.restore(route("home"), route("login"));

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    location: { href: "" },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  setActivePinia(createPinia());
  listQueryMemory.clear();
  listQueryMemory.remember(homeRoute({ page: "3" }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("logging out forgets the remembered list pages", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue(user("u1"));
  vi.spyOn(apiClient, "post").mockResolvedValue(undefined);
  const store = useAuthStore();
  await store.fetchUser();
  listQueryMemory.remember(homeRoute({ page: "3" }));

  await store.logout();

  expect(restoredHome()).toBeUndefined();
  expect(window.location.href).toBe("/login");
});

test("ending a guest session forgets the remembered list pages", async () => {
  const store = useAuthStore();
  store.signInAsGuest();
  listQueryMemory.remember(homeRoute({ page: "3" }));

  await store.logout();

  expect(restoredHome()).toBeUndefined();
});

test("signing in as someone else forgets the remembered list pages", async () => {
  vi.spyOn(apiClient, "post").mockResolvedValue(user("u2"));
  const store = useAuthStore();

  await store.signInWithPassword("u2", "secret");

  expect(store.user?.id).toBe("u2");
  expect(restoredHome()).toBeUndefined();
});

test("refreshing the same user keeps the remembered list pages", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue(user("u1"));
  const store = useAuthStore();
  await store.fetchUser();
  listQueryMemory.remember(homeRoute({ page: "3" }));

  await store.fetchUser();

  expect(restoredHome()).toBeDefined();
});

test("a failed logout keeps the remembered list pages for the active user", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue(user("u1"));
  vi.spyOn(apiClient, "post").mockRejectedValue(new Error("offline"));
  const store = useAuthStore();
  await store.fetchUser();
  listQueryMemory.remember(homeRoute({ page: "3" }));

  await store.logout();

  expect(store.user?.id).toBe("u1");
  expect(restoredHome()).toEqual({
    name: "home",
    query: { page: "3" },
    hash: "",
  });
});
