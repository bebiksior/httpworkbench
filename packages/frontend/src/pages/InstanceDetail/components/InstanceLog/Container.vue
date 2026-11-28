<script setup lang="ts">
import type { Log } from "shared";
import { computed, defineAsyncComponent, toRefs } from "vue";
import { useTimeAgo } from "@vueuse/core";
import dayjs from "dayjs";
import { HTTPLog } from "./components/HTTPLog";
import { DNSLog } from "./components/DNSLog";
import {
  smtpLogDisplayModes,
  useSmtpLogDisplay,
} from "./components/SMTPLog/useSmtpLogDisplay";

const SMTPLog = defineAsyncComponent(() =>
  import("./components/SMTPLog").then((module) => module.SMTPLog),
);

const props = defineProps<{
  log: Log;
  canShowResponse?: (label: string) => boolean;
}>();
const emit = defineEmits<{
  selectResponse: [label: string];
}>();

const { log } = toRefs(props);
const {
  displayMode: smtpDisplayMode,
  displayedRaw: smtpDisplayedRaw,
  setDisplayMode: setSmtpDisplayMode,
} = useSmtpLogDisplay(() => log.value.raw);

const badgeClass = computed(() => {
  switch (log.value.type) {
    case "http":
      return "border-sky-400/30 bg-sky-400/10 text-sky-600 dark:text-sky-300";
    case "dns":
      return "border-amber-400/30 bg-amber-400/10 text-amber-700 dark:text-amber-300";
    case "smtp":
      return "border-violet-400/30 bg-violet-400/10 text-violet-600 dark:text-violet-300";
    default:
      return "border-surface-300/40 bg-surface-300/10 text-surface-600 dark:text-surface-300";
  }
});

const relativeTimestamp = useTimeAgo(() => log.value.timestamp);
const formattedTimestamp = computed(() => {
  const logDate = dayjs(log.value.timestamp);
  if (dayjs().diff(logDate, "day") >= 1) {
    return logDate.format("MMM D, YYYY h:mm A");
  }
  return relativeTimestamp.value;
});

const absoluteTimestamp = computed(() =>
  dayjs(log.value.timestamp).format("MMM D, YYYY h:mm:ss A"),
);

const handleMouseLeave = (event: MouseEvent) => {
  const card = event.currentTarget;
  const active = document.activeElement;
  if (
    card instanceof HTMLElement &&
    active instanceof HTMLElement &&
    card.contains(active) &&
    active.closest(".cm-editor") !== null
  ) {
    active.blur();
  }
};
</script>

<template>
  <div
    class="border border-surface-200 dark:border-surface-700 rounded-lg overflow-hidden bg-white dark:bg-surface-800 shadow-sm"
    @mouseleave="handleMouseLeave"
  >
    <div
      class="flex items-center justify-between gap-2 border-b border-surface-200 bg-surface-50 px-3 py-2 text-xs text-surface-700 dark:border-surface-700 dark:bg-surface-900/50 dark:text-surface-400 sm:px-4 sm:py-3"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <span
          class="shrink-0 rounded border px-1.5 py-0.5 font-semibold leading-none"
          :class="badgeClass"
        >
          {{ log.type.toUpperCase() }}
        </span>
        <span
          class="min-w-0 truncate font-mono text-surface-800 dark:text-surface-300"
          >{{ log.address }}</span
        >
        <button
          v-if="log.route && canShowResponse?.(log.route)"
          type="button"
          class="min-w-0 cursor-pointer truncate rounded font-mono text-surface-500 transition-colors hover:text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 dark:text-surface-400 dark:hover:text-surface-100"
          :title="`Served the ${log.route} response`"
          :aria-label="`Served the ${log.route} response. Show it`"
          @click.stop="emit('selectResponse', log.route)"
        >
          → {{ log.route }}
        </button>
        <span
          v-else-if="log.route"
          class="min-w-0 truncate font-mono text-surface-500 dark:text-surface-400"
          :title="`Served the ${log.route} response`"
        >
          → {{ log.route }}
        </span>
      </div>
      <div
        class="flex min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap text-right"
      >
        <span>{{ formattedTimestamp }}</span>
        <span class="text-surface-500 dark:text-surface-500">•</span>
        <span
          class="hidden text-surface-600 dark:text-surface-500 min-[420px]:inline"
          :title="absoluteTimestamp"
          >{{ absoluteTimestamp }}</span
        >
        <template v-if="log.type === 'smtp'">
          <span class="text-surface-500 dark:text-surface-500">•</span>
          <div
            class="flex rounded-md bg-surface-200/70 p-0.5 dark:bg-surface-900/60"
            role="tablist"
            aria-label="SMTP view"
          >
            <button
              v-for="entry in smtpLogDisplayModes"
              :key="entry.id"
              type="button"
              role="tab"
              :aria-selected="smtpDisplayMode === entry.id"
              :title="entry.title"
              class="h-5 cursor-pointer rounded px-2 text-[11px] font-medium leading-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-primary"
              :class="
                smtpDisplayMode === entry.id
                  ? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-surface-0'
                  : 'text-surface-500 hover:text-surface-900 dark:text-surface-400 dark:hover:text-surface-0'
              "
              @click.stop="setSmtpDisplayMode(entry.id)"
            >
              {{ entry.label }}
            </button>
          </div>
        </template>
      </div>
    </div>
    <div class="p-0">
      <HTTPLog v-if="log.type === 'http'" :log="log" />
      <DNSLog v-else-if="log.type === 'dns'" :log="log" />
      <SMTPLog
        v-else-if="log.type === 'smtp'"
        :raw="log.raw"
        :displayed-raw="smtpDisplayedRaw"
        :mode="smtpDisplayMode"
      />
      <div v-else class="p-4 text-surface-700 dark:text-surface-400">
        Unknown log type
      </div>
    </div>
  </div>
</template>
