import { shallowRef, toValue, watch, type MaybeRefOrGetter } from "vue";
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

  watch(
    () => toValue(html),
    async (value, _, onCleanup) => {
      if (value === undefined) {
        email.value = undefined;
        return;
      }
      if (sanitizer !== undefined) {
        email.value = sanitizer(value);
        return;
      }
      email.value = undefined;
      let cancelled = false;
      onCleanup(() => {
        cancelled = true;
      });
      const sanitized = await sanitizeEmail(value);
      if (!cancelled) {
        email.value = sanitized;
      }
    },
    { immediate: true },
  );

  return email;
};
