<script setup lang="ts">
import { ref, shallowRef, toRefs, watch } from "vue";
import { EmailFrame } from "@/components/EmailFrame";
import { HttpEditor } from "@/components/HttpEditor";
import { loadSmtpLogRender, type SmtpLogRender } from "./smtpLogRender";
import type { SmtpLogDisplayMode } from "./useSmtpLogDisplay";

const props = defineProps<{
  raw: string;
  displayedRaw: string;
  mode: SmtpLogDisplayMode;
}>();
const { raw, mode } = toRefs(props);

const render = shallowRef<SmtpLogRender>();
const renderFailed = ref(false);
const allowRemote = ref(false);

watch(
  () => (mode.value === "html" ? raw.value : undefined),
  async (value, _, onCleanup) => {
    if (value === undefined) {
      return;
    }
    let cancelled = false;
    onCleanup(() => {
      cancelled = true;
    });
    try {
      const result = await loadSmtpLogRender(value);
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
</script>

<template>
  <template v-if="mode === 'html'">
    <div
      v-if="render?.email?.hasRemoteContent && !allowRemote"
      class="flex items-center justify-between gap-3 border-b border-surface-200 bg-surface-50 px-4 py-1.5 text-xs text-surface-600 dark:border-surface-700 dark:bg-surface-900/40 dark:text-surface-300"
    >
      Remote images are blocked
      <button
        type="button"
        class="rounded px-1.5 py-0.5 font-medium text-surface-900 transition-colors duration-150 hover:bg-surface-200 dark:text-surface-0 dark:hover:bg-surface-700"
        @click="allowRemote = true"
      >
        Load images
      </button>
    </div>
    <EmailFrame
      v-if="render?.email"
      :email="render.email"
      :allow-remote="allowRemote"
      fit-content
    />
    <pre
      v-else-if="render?.text"
      class="max-h-[600px] overflow-auto px-4 py-3 font-sans text-sm leading-relaxed break-words whitespace-pre-wrap text-surface-800 dark:text-surface-100"
      >{{ render.text }}</pre>
    <p
      v-else-if="render || renderFailed"
      class="px-4 py-3 text-sm text-surface-500 dark:text-surface-400"
    >
      {{
        renderFailed
          ? "Could not parse this message"
          : "This message has no body to render"
      }}
    </p>
    <div v-else class="h-[50px]" />
  </template>
  <HttpEditor
    v-else
    :model-value="displayedRaw"
    syntax="smtp"
    readonly
    auto-height
  />
</template>
