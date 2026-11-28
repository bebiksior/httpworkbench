<script setup lang="ts">
import { useClipboard } from "@vueuse/core";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Tag from "primevue/tag";
import type { InstanceSummary } from "shared";
import { computed, onBeforeUnmount, toRefs, useTemplateRef } from "vue";
import { useConfirmInline, useNotify } from "@/composables";
import { config } from "@/config";
import { useDeleteInstance } from "@/queries/domains/useInstances";
import { usePrefetchInstanceDetail } from "@/queries/domains/useInstanceDetail";
import { loadInstanceDetailPage } from "@/pages/InstanceDetail/load";
import { isPresent } from "@/utils/types";

const props = defineProps<{
  instance: InstanceSummary;
}>();

const { instance } = toRefs(props);

const notify = useNotify();
const confirmInline = useConfirmInline();
const deleteMutation = useDeleteInstance();
const prefetchInstanceDetail = usePrefetchInstanceDetail();

const instanceHost = computed(() => config.getInstanceHost(instance.value.id));

const displayName = computed(() => {
  const label = instance.value.label;
  if (isPresent(label) && label !== "") {
    return label;
  }
  return `Instance ${instance.value.id}`;
});

const formattedDate = computed(() => {
  return new Date(instance.value.createdAt).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
});

const { copy, copied } = useClipboard({ copiedDuring: 1200, legacy: true });
const handleCopyClick = () => copy(instanceHost.value);

const handlePrefetch = () => {
  void Promise.all([
    loadInstanceDetailPage(),
    prefetchInstanceDetail(instance.value.id),
  ]);
};

const card = useTemplateRef<HTMLElement>("card");
// A confirmed delete removes this card; keep keyboard focus in the list.
onBeforeUnmount(() => {
  const item = card.value?.closest("li");
  if (item?.contains(document.activeElement) !== true) {
    return;
  }
  const neighbour = item.nextElementSibling ?? item.previousElementSibling;
  neighbour?.querySelector<HTMLElement>("a[href]")?.focus();
});

const handleDeleteClick = (event: Event) => {
  if (instance.value.locked) {
    notify.error("Instance is locked");
    return;
  }
  const logs = instance.value.logCount;
  confirmInline(event, {
    message:
      logs === 0
        ? `Delete ${displayName.value}?`
        : `Delete ${displayName.value} and its ${logs.toLocaleString()} ${logs === 1 ? "log" : "logs"}?`,
    acceptLabel: "Delete",
    accept: () =>
      deleteMutation.mutate(instance.value.id, {
        onError: (err: Error) => {
          notify.error("Failed to delete instance", err);
        },
      }),
  });
};
</script>

<template>
  <article
    ref="card"
    :class="[
      'relative select-none bg-white dark:bg-surface-800 border rounded-lg p-3 sm:p-5 transition-colors',
      instance.locked
        ? 'border-surface-300 dark:border-surface-700/50 opacity-60'
        : 'border-surface-200 dark:border-surface-700 hover:border-primary',
    ]"
  >
    <RouterLink
      :to="`/instances/${instance.id}`"
      draggable="false"
      class="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :aria-label="`Open ${displayName}`"
      @pointerenter="handlePrefetch"
      @pointerdown="handlePrefetch"
      @focus="handlePrefetch"
    />
    <div
      class="pointer-events-none relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div class="min-w-0 shrink-0">
        <div class="flex items-center gap-2 mb-1">
          <h2
            class="min-w-0 truncate text-base font-semibold text-surface-900 dark:text-surface-0 sm:text-lg"
          >
            {{ displayName }}
          </h2>
          <Tag
            v-if="instance.public"
            value="Public"
            severity="success"
            rounded
          />
          <i v-if="instance.locked" class="pi pi-lock text-surface-400" />
        </div>
        <div
          class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm"
        >
          <span>
            <span class="text-surface-400">Created</span>
            <span
              class="ml-1 text-[11px] text-surface-600 dark:text-surface-200 sm:text-xs"
            >
              {{ formattedDate }}
            </span>
          </span>
          <span>
            <span class="text-surface-400">Logs</span>
            <span
              class="ml-1 text-[11px] text-surface-600 dark:text-surface-200 sm:text-xs"
            >
              {{ instance.logCount.toLocaleString() }}
            </span>
          </span>
        </div>
      </div>

      <div
        class="pointer-events-auto relative z-10 flex min-w-0 items-center gap-1.5 sm:gap-2"
      >
        <InputText
          :value="instanceHost"
          readonly
          :aria-label="`Host for ${displayName}`"
          class="min-w-0 flex-1 select-text font-mono text-xs sm:w-80 sm:text-sm"
        />
        <Button
          :icon="copied ? 'pi pi-check' : 'pi pi-copy'"
          severity="secondary"
          outlined
          size="small"
          class="shrink-0"
          :aria-label="copied ? 'Copied' : 'Copy instance host'"
          v-tooltip.top="'Copy host'"
          @click="handleCopyClick"
        />
        <span
          class="shrink-0 inline-flex"
          v-tooltip.top="
            instance.locked ? 'Unlock instance to delete' : undefined
          "
        >
          <Button
            :icon="
              deleteMutation.isPending.value
                ? 'pi pi-spin pi-spinner'
                : 'pi pi-trash'
            "
            severity="danger"
            outlined
            size="small"
            aria-label="Delete instance"
            :disabled="instance.locked || deleteMutation.isPending.value"
            :loading="deleteMutation.isPending.value"
            @click="handleDeleteClick"
          />
        </span>
      </div>
    </div>
  </article>
</template>
