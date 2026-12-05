import type { PhoneProviderConfig } from "shared";
import { effectScope, nextTick, ref } from "vue";
import { expect, test } from "vitest";
import { useProviderDraft } from "./useProviderDraft";

const saved = (username: string): PhoneProviderConfig => ({
  provider: "textverified",
  credentials: { username, apiKey: "••••" },
  createdAt: 1,
});

const setup = (initial?: PhoneProviderConfig) => {
  const config = ref<PhoneProviderConfig | undefined>(initial);
  const draft = effectScope().run(() =>
    useProviderDraft(ref("textverified"), config),
  );
  if (draft === undefined) throw new Error("scope stopped");
  return { config, ...draft };
};

test("the draft starts from the saved non-secret fields", () => {
  const { draft, isEntering } = setup(saved("me@example.com"));

  expect(draft.value).toEqual({ username: "me@example.com", apiKey: "" });
  expect(isEntering.value).toBe(false);
});

test("a refetched config does not wipe credentials being edited", async () => {
  const { config, draft, startEditing } = setup(saved("me@example.com"));
  startEditing();
  draft.value = { username: "new@example.com", apiKey: "secret" };

  config.value = saved("other@example.com");
  await nextTick();

  expect(draft.value).toEqual({
    username: "new@example.com",
    apiKey: "secret",
  });
});

test("a refetched config refreshes the draft when not editing", async () => {
  const { config, draft } = setup(saved("me@example.com"));

  config.value = saved("other@example.com");
  await nextTick();

  expect(draft.value).toEqual({ username: "other@example.com", apiKey: "" });
});

test("stopping an edit restores the latest saved values", async () => {
  const { config, draft, isEditing, startEditing, stopEditing } = setup(
    saved("me@example.com"),
  );
  startEditing();
  draft.value = { username: "typo", apiKey: "secret" };
  config.value = saved("other@example.com");
  await nextTick();

  stopEditing();

  expect(isEditing.value).toBe(false);
  expect(draft.value).toEqual({ username: "other@example.com", apiKey: "" });
});

test("saving needs every field filled in", () => {
  const { draft, canSave, isEntering } = setup();

  expect(isEntering.value).toBe(true);
  expect(canSave.value).toBe(false);
  draft.value = { username: "me@example.com", apiKey: "  " };
  expect(canSave.value).toBe(false);
  draft.value = { username: "me@example.com", apiKey: "secret" };
  expect(canSave.value).toBe(true);
});

test("a refetched config preserves a dirty first-time draft until save or cancel", async () => {
  const { config, draft, isEditing, isEntering, stopEditing } = setup();
  draft.value.username = "new@example.com";
  draft.value.apiKey = "secret";

  config.value = saved("other@example.com");
  await nextTick();

  expect(isEditing.value).toBe(true);
  expect(isEntering.value).toBe(true);
  expect(draft.value).toEqual({
    username: "new@example.com",
    apiKey: "secret",
  });

  stopEditing();
  expect(isEditing.value).toBe(false);
  expect(isEntering.value).toBe(false);
  expect(draft.value).toEqual({ username: "other@example.com", apiKey: "" });
});

test("a refetched config replaces a clean first-time form", async () => {
  const { config, draft, isEditing, isEntering } = setup();

  config.value = saved("other@example.com");
  await nextTick();

  expect(isEditing.value).toBe(false);
  expect(isEntering.value).toBe(false);
  expect(draft.value).toEqual({ username: "other@example.com", apiKey: "" });
});
