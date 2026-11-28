<script setup lang="ts">
import { ref, shallowRef, toRefs, watch } from "vue";
import { EmailFrame, RemoteContentNotice } from "@/components/EmailFrame";
import { HttpEditor } from "@/components/HttpEditor";
import { MessageSummary } from "./MessageSummary";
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
    <MessageSummary
      v-if="render"
      :from="render.from"
      :to="render.to"
      :subject="render.subject"
      :attachments="render.attachments"
    />
    <RemoteContentNotice
      v-if="render?.email?.hasRemoteContent && !allowRemote"
      @load="allowRemote = true"
    />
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
