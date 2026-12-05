import { ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from "vue";
import type { SanitizedEmail, sanitizeEmailHtml } from "./sanitizeEmail";

let sanitizer: typeof sanitizeEmailHtml | undefined;

export const sanitizeEmail = async (html: string) => {
  sanitizer ??= (await import("./sanitizeEmail")).sanitizeEmailHtml;
  return sanitizer(html);
};

export const useSanitizedEmail = (
  html: MaybeRefOrGetter<string | undefined>,
) => {
  const email = shallowRef<SanitizedEmail>();
  const failed = ref(false);

  watch(
    () => toValue(html),
    async (value, _, onCleanup) => {
      failed.value = false;
      if (value === undefined) {
        email.value = undefined;
        return;
      }
      if (sanitizer !== undefined) {
        try {
          email.value = sanitizer(value);
        } catch {
          email.value = undefined;
          failed.value = true;
        }
        return;
      }
      email.value = undefined;
      let cancelled = false;
      onCleanup(() => {
        cancelled = true;
      });
      try {
        const sanitized = await sanitizeEmail(value);
        if (!cancelled) {
          email.value = sanitized;
        }
      } catch {
        if (!cancelled) {
          email.value = undefined;
          failed.value = true;
        }
      }
    },
    { immediate: true },
  );

  return { email, failed };
};
