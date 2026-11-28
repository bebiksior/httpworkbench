<script setup lang="ts">
import { useClipboard } from "@vueuse/core";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Tag from "primevue/tag";
import type { MailboxSummary } from "shared";
import { computed, onBeforeUnmount, useTemplateRef } from "vue";
import { useConfirmInline, useNotify } from "@/composables";
import { useDeleteMailbox } from "@/queries/domains/useMailboxes";

const props = defineProps<{ mailbox: MailboxSummary }>();

const notify = useNotify();
const confirmInline = useConfirmInline();
const deleteMutation = useDeleteMailbox();

const displayName = computed(
  () => props.mailbox.label ?? `Mailbox ${props.mailbox.id}`,
);

const formattedDate = computed(() =>
  new Date(props.mailbox.createdAt).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
);

const { copy, copied } = useClipboard({ copiedDuring: 1200, legacy: true });
const copyAddress = () => copy(props.mailbox.address);

const card = useTemplateRef<HTMLElement>("card");
let isDeleting = false;
// The delete button is disabled while pending, which drops focus to the body
// before this card unmounts; hand it to a neighbouring card instead.
onBeforeUnmount(() => {
  const item = card.value?.closest("li");
  const active = document.activeElement;
  if (
    !isDeleting ||
    item === null ||
    item === undefined ||
    (active !== document.body && !item.contains(active))
  ) {
    return;
  }
  const neighbour = item.nextElementSibling ?? item.previousElementSibling;
  neighbour?.querySelector<HTMLElement>("a[href]")?.focus();
});

const deleteMailbox = (event: Event) => {
  if (props.mailbox.locked) {
    notify.error("Mailbox is locked");
    return;
  }
  const count = props.mailbox.messageCount;
  confirmInline(event, {
    message:
      count === 0
        ? `Delete ${displayName.value}?`
        : `Delete ${displayName.value} and its ${count} ${count === 1 ? "message" : "messages"}?`,
    acceptLabel: "Delete",
    accept: () => {
      isDeleting = true;
      deleteMutation.mutate(props.mailbox.id, {
        onError: (err) => {
          isDeleting = false;
          notify.error("Failed to delete mailbox", err);
        },
      });
    },
  });
};
</script>

<template>
  <article
    ref="card"
    class="relative select-none rounded-lg border border-surface-200 bg-white p-3 transition-colors hover:border-primary sm:p-5 dark:border-surface-700 dark:bg-surface-800"
  >
    <RouterLink
      :to="`/mail/${mailbox.id}`"
      draggable="false"
      class="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :aria-label="`Open ${displayName}`"
    />
    <div
      class="pointer-events-none relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div class="min-w-0 sm:flex-1">
        <div class="mb-1 flex items-center gap-2">
          <h2
            class="min-w-0 truncate text-base font-semibold text-surface-900 dark:text-surface-0 sm:text-lg"
          >
            {{ displayName }}
          </h2>
          <Tag
            v-if="mailbox.public"
            value="Public"
            severity="success"
            rounded
          />
          <i
            v-if="mailbox.locked"
            class="pi pi-lock shrink-0 text-surface-400"
            aria-label="Locked"
          />
          <span
            v-if="mailbox.unreadCount > 0"
            class="min-w-6 shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums text-primary-contrast"
            :aria-label="`${mailbox.unreadCount} unread`"
          >
            {{ mailbox.unreadCount }}
          </span>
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
            <span class="text-surface-400">Messages</span>
            <span
              class="ml-1 text-[11px] text-surface-600 dark:text-surface-200 sm:text-xs"
            >
              {{ mailbox.messageCount.toLocaleString() }}
            </span>
          </span>
        </div>
      </div>

      <div
        class="pointer-events-auto relative z-10 flex min-w-0 items-center gap-1.5 sm:gap-2"
      >
        <InputText
          :value="mailbox.address"
          readonly
          :aria-label="`Address of ${displayName}`"
          class="min-w-0 flex-1 select-text font-mono text-xs sm:w-80 sm:text-sm"
        />
        <Button
          :icon="copied ? 'pi pi-check' : 'pi pi-copy'"
          severity="secondary"
          outlined
          size="small"
          class="size-9! shrink-0"
          :aria-label="copied ? 'Copied' : 'Copy address'"
          v-tooltip.top="'Copy address'"
          @click="copyAddress"
        />
        <span
          class="inline-flex shrink-0"
          v-tooltip.top="
            mailbox.locked ? 'Unlock mailbox to delete' : undefined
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
            class="size-9! shrink-0"
            aria-label="Delete mailbox"
            :disabled="mailbox.locked || deleteMutation.isPending.value"
            @click="deleteMailbox"
          />
        </span>
      </div>
    </div>
  </article>
</template>
