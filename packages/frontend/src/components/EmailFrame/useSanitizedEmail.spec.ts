import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const settle = async () => {
  for (let index = 0; index < 5; index += 1) {
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

describe("useSanitizedEmail", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock("./sanitizeEmail");
  });

  test("reports a sanitizer that fails to load instead of loading forever", async () => {
    vi.doMock("./sanitizeEmail", () => {
      throw new Error("chunk failed to load");
    });
    const { useSanitizedEmail } = await import("./useSanitizedEmail");
    const scope = effectScope();
    const state = scope.run(() => useSanitizedEmail(ref("<p>hi</p>")));

    await settle();
    expect(state?.email.value).toBeUndefined();
    expect(state?.failed.value).toBe(true);
    scope.stop();
  });

  test("sanitizes once the sanitizer loads and clears an earlier failure", async () => {
    vi.doMock("./sanitizeEmail", () => ({
      sanitizeEmailHtml: (html: string) => ({
        head: "",
        body: html,
        hasRemoteContent: false,
      }),
    }));
    const { useSanitizedEmail } = await import("./useSanitizedEmail");
    const html = ref<string | undefined>("<p>hi</p>");
    const scope = effectScope();
    const state = scope.run(() => useSanitizedEmail(html));

    await settle();
    expect(state?.email.value?.body).toBe("<p>hi</p>");
    expect(state?.failed.value).toBe(false);

    html.value = undefined;
    await nextTick();
    expect(state?.email.value).toBeUndefined();
    scope.stop();
  });

  test("clears the previous email and marks failed when the cached sanitizer throws", async () => {
    let calls = 0;
    vi.doMock("./sanitizeEmail", () => ({
      sanitizeEmailHtml: (html: string) => {
        calls += 1;
        if (calls === 2) {
          throw new Error("sanitizer failed");
        }
        return { head: "", body: html, hasRemoteContent: false };
      },
    }));
    const { useSanitizedEmail } = await import("./useSanitizedEmail");
    const html = ref<string | undefined>("<p>first</p>");
    const scope = effectScope();
    const state = scope.run(() => useSanitizedEmail(html));

    await settle();
    expect(state?.email.value?.body).toBe("<p>first</p>");
    expect(state?.failed.value).toBe(false);

    html.value = "<p>second</p>";
    await settle();
    expect(state?.email.value).toBeUndefined();
    expect(state?.failed.value).toBe(true);
    scope.stop();
  });
});
