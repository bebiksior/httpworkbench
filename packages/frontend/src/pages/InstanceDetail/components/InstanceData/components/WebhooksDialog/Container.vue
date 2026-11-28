<script setup lang="ts">
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import MultiSelect from "primevue/multiselect";
import { computed } from "vue";
import { useRouter } from "vue-router";
import { useWebhooks } from "@/queries/domains/useWebhooks";

defineProps<{
  selectedIds: string[];
  isUpdating: boolean;
}>();
const emit = defineEmits<{
  change: [webhookIds: string[]];
}>();
const visible = defineModel<boolean>("visible", { required: true });

const { data: webhooks } = useWebhooks();

const router = useRouter();
const openWebhookSettings = () =>
  router.push({
    name: "settings",
    query: { section: "webhooks", create: "1" },
  });

const webhookOptions = computed(() => {
  return (webhooks.value ?? []).map((webhook) => ({
    label: webhook.name,
    value: webhook.id,
  }));
});
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Webhooks"
    dismissable-mask
    :draggable="false"
    :style="{ width: 'min(28rem, calc(100vw - 2rem))' }"
  >
    <div
      v-if="webhooks !== undefined && webhookOptions.length === 0"
      class="flex flex-col items-start gap-3"
    >
      <p class="text-sm text-surface-600 dark:text-surface-300">
        No webhooks yet. Add a Discord webhook in Settings to get notified when
        this instance logs a request.
      </p>
      <Button
        label="Add a webhook"
        icon="pi pi-arrow-right"
        icon-pos="right"
        size="small"
        autofocus
        @click="openWebhookSettings"
      />
    </div>
    <div v-else class="flex flex-col gap-3">
      <MultiSelect
        :model-value="selectedIds"
        :options="webhookOptions"
        option-label="label"
        option-value="value"
        placeholder="Select webhooks to notify"
        aria-label="Webhooks"
        class="w-full"
        size="small"
        display="chip"
        :loading="isUpdating"
        :disabled="isUpdating"
        @update:model-value="emit('change', $event)"
      />
      <p class="text-xs text-surface-600 dark:text-surface-400">
        Selected Discord webhooks will be notified when logs are created for
        this instance. Changes save automatically.
      </p>
    </div>
  </Dialog>
</template>
