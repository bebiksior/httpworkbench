import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  parse: vi.fn(async (raw: string) => ({
    to: [],
    attachments: [],
    subject: raw,
    html: raw.startsWith("html") ? `<p>${raw}</p>` : undefined,
  })),
  sanitize: vi.fn(async (html: string) => ({
    head: "",
    body: html,
    hasRemoteContent: false,
  })),
}));

vi.mock("./smtpLogMessage", () => ({ parseSmtpLogPreview: mocks.parse }));
vi.mock("@/components/EmailFrame", () => ({ sanitizeEmail: mocks.sanitize }));

beforeEach(() => {
  vi.resetModules();
  mocks.parse.mockClear();
  mocks.sanitize.mockClear();
});

describe("loadSmtpLogRender", () => {
  test("renders a log once per cache key", async () => {
    const { loadSmtpLogRender } = await import("./smtpLogRender");
    const first = loadSmtpLogRender("log-1", "html body");
    const second = loadSmtpLogRender("log-1", "html body");

    expect(second).toBe(first);
    expect(await first).toEqual({
      to: [],
      attachments: [],
      subject: "html body",
      email: { head: "", body: "<p>html body</p>", hasRemoteContent: false },
    });
    expect(mocks.parse).toHaveBeenCalledTimes(1);
  });

  test("keeps recently used renders when evicting", async () => {
    const { loadSmtpLogRender } = await import("./smtpLogRender");
    loadSmtpLogRender("log-0", "first");
    for (let index = 1; index < 50; index += 1) {
      loadSmtpLogRender(`log-${index}`, `raw ${index}`);
    }
    loadSmtpLogRender("log-0", "first");
    loadSmtpLogRender("log-50", "raw 50");
    expect(mocks.parse).toHaveBeenCalledTimes(51);

    loadSmtpLogRender("log-0", "first");
    expect(mocks.parse).toHaveBeenCalledTimes(51);
    loadSmtpLogRender("log-1", "raw 1");
    expect(mocks.parse).toHaveBeenCalledTimes(52);
  });

  test("forgets failed renders so they can be retried", async () => {
    const { loadSmtpLogRender } = await import("./smtpLogRender");
    mocks.parse.mockRejectedValueOnce(new Error("bad message"));
    await expect(loadSmtpLogRender("log-1", "broken")).rejects.toThrow(
      "bad message",
    );

    await loadSmtpLogRender("log-1", "broken");
    expect(mocks.parse).toHaveBeenCalledTimes(2);
  });

  test("re-renders when raw changes under the same cache key", async () => {
    const { loadSmtpLogRender } = await import("./smtpLogRender");
    const first = await loadSmtpLogRender("log-1", "html first");
    const second = await loadSmtpLogRender("log-1", "html second");

    expect(first.subject).toBe("html first");
    expect(second.subject).toBe("html second");
    expect(mocks.parse).toHaveBeenCalledTimes(2);
  });
});
