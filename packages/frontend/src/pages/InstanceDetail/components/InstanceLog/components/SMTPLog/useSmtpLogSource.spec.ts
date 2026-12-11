import { setSSRHandler } from "@vueuse/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  setSSRHandler("getDefaultStorage", () => undefined);
});

const useStorage = (stored: string | null) => {
  const storage = {
    getItem: vi.fn(() => stored),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };
  setSSRHandler("getDefaultStorage", () => storage);
  return storage;
};

const qp = (body: string) =>
  `CLIENT: 198.51.100.10\n\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${body}`;

describe("SMTP log display", () => {
  test("shares the mode and updates the decoded content when a row changes", async () => {
    const { smtpDisplayMode } = await import("./displayMode");
    const { useSmtpLogSource } = await import("./useSmtpLogSource");
    const raw = ref(qp("hello=20world"));
    const first = useSmtpLogSource(raw);
    const second = useSmtpLogSource(ref(qp("another=20message")));

    expect(smtpDisplayMode.value).toBe("html");
    expect(first.value).toBe(raw.value);
    smtpDisplayMode.value = "decoded";
    expect(first.value).toBe(qp("hello world"));
    expect(second.value).toBe(qp("another message"));
    raw.value = qp("new=20content");
    expect(first.value).toBe(qp("new content"));
    smtpDisplayMode.value = "raw";
    expect(first.value).toBe(raw.value);
  });

  test("reads the stored preference once for all log rows", async () => {
    const { getItem } = useStorage("decoded");
    const { useSmtpLogSource } = await import("./useSmtpLogSource");
    const readsBeforeRows = getItem.mock.calls.length;
    const rows = [1, 2, 3].map(() => useSmtpLogSource(ref(qp("a=20b"))));
    await nextTick();
    expect(rows.map((row) => row.value)).toEqual([
      qp("a b"),
      qp("a b"),
      qp("a b"),
    ]);
    expect(getItem).toHaveBeenCalledTimes(readsBeforeRows);
  });

  test("falls back to HTML for an unknown stored preference", async () => {
    useStorage("pdf");
    const { smtpDisplayMode } = await import("./displayMode");
    expect(smtpDisplayMode.value).toBe("html");
  });

  test("stores the chosen mode", async () => {
    const { setItem } = useStorage(null);
    const { smtpDisplayMode } = await import("./displayMode");
    smtpDisplayMode.value = "raw";
    await nextTick();
    expect(setItem).toHaveBeenCalledWith(
      "httpworkbench.smtp.displayMode",
      "raw",
    );
  });

  test("still switches modes when browser storage is blocked", async () => {
    setSSRHandler("getDefaultStorage", () => {
      throw new Error("SecurityError: storage blocked");
    });
    const { smtpDisplayMode } = await import("./displayMode");
    const { useSmtpLogSource } = await import("./useSmtpLogSource");
    const source = useSmtpLogSource(ref(qp("hello=20world")));
    expect(smtpDisplayMode.value).toBe("html");
    smtpDisplayMode.value = "decoded";
    expect(source.value).toBe(qp("hello world"));
  });
});
