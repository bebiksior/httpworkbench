import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ref } from "vue";

let useSmtpLogDisplay: typeof import("./useSmtpLogDisplay").useSmtpLogDisplay;

beforeEach(async () => {
  vi.resetModules();
  ({ useSmtpLogDisplay } = await import("./useSmtpLogDisplay"));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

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
    const getItem = vi.fn(() => "decoded");
    vi.stubGlobal("window", { localStorage: { getItem, setItem: vi.fn() } });
    const display = await import("./useSmtpLogDisplay");

    const rows = [1, 2, 3].map(() => display.useSmtpLogDisplay(ref(qp(""))));

    expect(rows.map((row) => row.displayMode.value)).toEqual([
      "decoded",
      "decoded",
      "decoded",
    ]);
    expect(getItem).toHaveBeenCalledTimes(1);
  });

  test("updates displayed content when the log changes", () => {
    const raw = ref(qp("hello=20world"));
    const display = useSmtpLogDisplay(raw);

    display.setDisplayMode("decoded");
    raw.value = qp("second=20message");

    expect(display.displayedRaw.value).toBe(qp("second message"));
  });
});
