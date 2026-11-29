import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import type { Phone } from "shared";
import { createApp, effectScope } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { phonesApi } from "@/api/domains/phones";
import { ApiError } from "@/api/errors";
import { usePhoneSms } from "@/queries/domains/usePhones";
import { queryKeys } from "@/queries/keys";

const route = vi.hoisted(() => ({ query: {} as Record<string, string> }));

vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({}),
}));

import { usePhonesPage } from "./usePhonesPage";

const queryClient = new QueryClient();
const app = createApp({}).use(VueQueryPlugin, { queryClient });
let scope = effectScope();
const run = <T>(callback: () => T) =>
  app.runWithContext(() => scope.run(callback) as T);

afterEach(() => {
  scope.stop();
  scope = effectScope();
  vi.useRealTimers();
  vi.restoreAllMocks();
  queryClient.clear();
  route.query = {};
});

const phone: Phone = {
  id: "p1",
  provider: "textverified",
  number: "+13305550100",
  state: "active",
  alwaysOn: true,
};

const pending = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test("providers, numbers and a linked number's SMS are requested at once and the numbers show before the providers load", async () => {
  route.query = { phone: "p1" };
  const providers =
    pending<Awaited<ReturnType<typeof phonesApi.getProviders>>>();
  const getProviders = vi
    .spyOn(phonesApi, "getProviders")
    .mockReturnValue(providers.promise);
  const getAll = vi.spyOn(phonesApi, "getAll").mockResolvedValue([phone]);
  const getSms = vi
    .spyOn(phonesApi, "getSms")
    .mockReturnValue(new Promise(() => undefined));

  const page = run(() => usePhonesPage());
  await vi.waitFor(() => expect(page.isLoading.value).toBe(false));

  expect(getProviders).toHaveBeenCalledTimes(1);
  expect(getAll).toHaveBeenCalledTimes(1);
  expect(getSms).toHaveBeenCalledWith("p1");
  expect(page.selected.value).toEqual(phone);
  providers.resolve([]);
});

test("a linked number's SMS fetched before the numbers load is not fetched again when its list mounts", async () => {
  route.query = { phone: "p1" };
  vi.spyOn(phonesApi, "getProviders").mockResolvedValue([]);
  const numbers = pending<Phone[]>();
  vi.spyOn(phonesApi, "getAll").mockReturnValue(numbers.promise);
  const getSms = vi
    .spyOn(phonesApi, "getSms")
    .mockResolvedValue({ messages: [] });

  run(() => usePhonesPage());
  await vi.waitFor(() =>
    expect(queryClient.getQueryData(queryKeys.phones.sms("p1"))).toBeDefined(),
  );
  numbers.resolve([phone]);

  const sms = run(() => usePhoneSms("p1"));
  await vi.waitFor(() => expect(sms.isSuccess.value).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(getSms).toHaveBeenCalledTimes(1);
});

test("without a provider the failed numbers request is not retried or shown", async () => {
  vi.useFakeTimers();
  const providers =
    pending<Awaited<ReturnType<typeof phonesApi.getProviders>>>();
  vi.spyOn(phonesApi, "getProviders").mockReturnValue(providers.promise);
  const getAll = vi
    .spyOn(phonesApi, "getAll")
    .mockRejectedValue(new ApiError("No phone provider configured", 409));

  const page = run(() => usePhonesPage());
  await vi.advanceTimersByTimeAsync(5_000);
  expect(getAll).toHaveBeenCalledTimes(1);
  expect(page.error.value).toBeUndefined();
  expect(page.isLoading.value).toBe(true);

  providers.resolve([]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(page.showNoProvider.value).toBe(true);
  expect(getAll).toHaveBeenCalledTimes(1);
});
