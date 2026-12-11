<script setup lang="ts">
import { toRefs } from "vue";
import { EmailFrame, RemoteContentNotice } from "@/components/EmailFrame";
import { HttpEditor } from "@/components/HttpEditor";
import { MessageSummary } from "./MessageSummary";
import { smtpDisplayMode as mode } from "./displayMode";
import { useSmtpLogSource } from "./useSmtpLogSource";
import { useSmtpLogRender } from "./useSmtpLogRender";

const props = defineProps<{
  logId: string;
  raw: string;
}>();
const { logId, raw } = toRefs(props);
const displayedRaw = useSmtpLogSource(raw);

const { render, renderFailed, allowRemote } = useSmtpLogRender(
  logId,
  raw,
  () => mode.value === "html",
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
