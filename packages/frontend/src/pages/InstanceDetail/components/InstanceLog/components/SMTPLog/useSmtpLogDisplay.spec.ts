import { setSSRHandler } from "@vueuse/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick, ref } from "vue";

let useSmtpLogDisplay: typeof import("./useSmtpLogDisplay").useSmtpLogDisplay;

beforeEach(async () => {
  vi.resetModules();
  ({ useSmtpLogDisplay } = await import("./useSmtpLogDisplay"));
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

describe("useSmtpLogDisplay", () => {
  test("renders HTML by default", () => {
    const display = useSmtpLogDisplay(ref(qp("hello=20world")));

    expect(display.displayMode.value).toBe("html");
  });

  test("skips decoding while the rendered HTML is shown", () => {
    const display = useSmtpLogDisplay(ref(qp("hello=20world")));

    expect(display.displayedRaw.value).toBe(qp("hello=20world"));
  });

  test("decodes content in decoded mode", () => {
    const raw = ref(qp("hello=20world"));
    const display = useSmtpLogDisplay(raw);

    display.setDisplayMode("decoded");

    expect(display.displayedRaw.value).toBe(qp("hello world"));
  });

  test("can switch back to raw content", () => {
    const raw = ref(qp("hello=20world"));
    const display = useSmtpLogDisplay(raw);

    display.setDisplayMode("raw");

    expect(display.displayMode.value).toBe("raw");
    expect(display.displayedRaw.value).toBe(qp("hello=20world"));
  });

  test("shares the chosen mode across log rows", () => {
    const first = useSmtpLogDisplay(ref(qp("first")));
    const second = useSmtpLogDisplay(ref(qp("second")));

    first.setDisplayMode("raw");

    expect(second.displayMode.value).toBe("raw");
  });

  test("reads the stored preference once for all log rows", async () => {
    vi.resetModules();
    const { getItem } = useStorage("decoded");
    const display = await import("./useSmtpLogDisplay");
    await nextTick();
    const readsBeforeRows = getItem.mock.calls.length;

    const rows = [1, 2, 3].map(() => display.useSmtpLogDisplay(ref(qp(""))));
    await nextTick();

    expect(rows.map((row) => row.displayMode.value)).toEqual([
      "decoded",
      "decoded",
      "decoded",
    ]);
    expect(getItem).toHaveBeenCalledTimes(readsBeforeRows);
  });

  test("falls back to HTML for an unknown stored preference", async () => {
    vi.resetModules();
    useStorage("pdf");
    const display = await import("./useSmtpLogDisplay");

    expect(display.useSmtpLogDisplay(ref(qp(""))).displayMode.value).toBe(
      "html",
    );
  });

  test("stores the chosen mode", async () => {
    vi.resetModules();
    const { setItem } = useStorage(null);
    const display = await import("./useSmtpLogDisplay");

    display.useSmtpLogDisplay(ref(qp(""))).setDisplayMode("raw");
    await nextTick();

    expect(setItem).toHaveBeenCalledWith(
      "httpworkbench.smtp.displayMode",
      "raw",
    );
  });

  test("updates displayed content when the log changes", () => {
    const raw = ref(qp("hello=20world"));
    const display = useSmtpLogDisplay(raw);

    display.setDisplayMode("decoded");
    raw.value = qp("second=20message");

    expect(display.displayedRaw.value).toBe(qp("second message"));
  });

  test("loads cleanly when browser localStorage access throws", async () => {
    vi.resetModules();
    setSSRHandler("getDefaultStorage", () => {
      throw new Error("SecurityError: storage blocked");
    });
    const display = await import("./useSmtpLogDisplay");
    const state = display.useSmtpLogDisplay(ref(qp("hello=20world")));

    expect(state.displayMode.value).toBe("html");
    state.setDisplayMode("decoded");
    expect(state.displayedRaw.value).toBe(qp("hello world"));
  });
});
