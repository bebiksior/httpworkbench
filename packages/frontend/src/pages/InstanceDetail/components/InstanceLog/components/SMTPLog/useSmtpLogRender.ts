import { ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from "vue";
import { loadSmtpLogRender, type SmtpLogRender } from "./smtpLogRender";

export const useSmtpLogRender = (
  logId: MaybeRefOrGetter<string>,
  raw: MaybeRefOrGetter<string>,
  isRendering: MaybeRefOrGetter<boolean>,
) => {
  const render = shallowRef<SmtpLogRender>();
  const renderFailed = ref(false);
  const allowRemote = ref(false);

  watch(
    () => [toValue(logId), toValue(raw)],
    () => {
      render.value = undefined;
      renderFailed.value = false;
      allowRemote.value = false;
    },
  );

  watch(
    () =>
      toValue(isRendering)
        ? { logId: toValue(logId), raw: toValue(raw) }
        : undefined,
    async (source, _, onCleanup) => {
      if (source === undefined) {
        return;
      }
      let cancelled = false;
      onCleanup(() => {
        cancelled = true;
      });
      try {
        const result = await loadSmtpLogRender(source.logId, source.raw);
        if (!cancelled) {
          render.value = result;
          renderFailed.value = false;
        }
      } catch {
        if (!cancelled) {
          renderFailed.value = true;
        }
      }
    },
    { immediate: true },
  );

  return { render, renderFailed, allowRemote };
};
