import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import { createApp, effectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { phonesApi } from "@/api/domains/phones";
import { queryKeys } from "../keys";
import { useSavePhoneProvider } from "./usePhones";

const queryClient = new QueryClient();
const scope = effectScope();
const app = createApp({}).use(VueQueryPlugin, { queryClient });
const run = <T>(callback: () => T) =>
  app.runWithContext(() => scope.run(callback) as T);

afterEach(() => {
  vi.restoreAllMocks();
  queryClient.clear();
});

test("replacing a provider discards its cached numbers and SMS", async () => {
  const smsKey = queryKeys.phones.sms("textverified:previous");
  queryClient.setQueryData(queryKeys.phones.all, [{ id: "previous" }]);
  queryClient.setQueryData(smsKey, { messages: [{ id: "old-code" }] });
  const provider = "textverified";
  vi.spyOn(phonesApi, "saveProvider").mockResolvedValue({
    provider,
    credentials: { username: "replacement" },
    createdAt: 0,
  });

  await run(() =>
    useSavePhoneProvider().mutateAsync({
      provider,
      credentials: { username: "replacement", apiKey: "test" },
    }),
  );

  expect(queryClient.getQueryData(queryKeys.phones.all)).toBeUndefined();
  expect(queryClient.getQueryData(smsKey)).toBeUndefined();
});

test("a reset save drops the typed API key from the mutation cache", async () => {
  vi.spyOn(phonesApi, "saveProvider").mockResolvedValue({
    provider: "textverified",
    credentials: { username: "user", apiKey: "••••cret" },
    createdAt: 0,
  });
  const mutation = run(() => useSavePhoneProvider());

  await mutation.mutateAsync({
    provider: "textverified",
    credentials: { username: "user", apiKey: "secret" },
  });
  mutation.reset();
  await new Promise((resolve) => setTimeout(resolve, 0));

  const variables = queryClient
    .getMutationCache()
    .getAll()
    .map((entry) => entry.state.variables);
  expect(JSON.stringify(variables)).not.toContain("secret");
});
