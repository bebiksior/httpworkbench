<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import { HttpEditor } from "@/components/HttpEditor";
import { GUEST_OWNER_ID, type Instance } from "shared";
import {
  ref,
  toRefs,
  computed,
  defineAsyncComponent,
  type ComponentPublicInstance,
} from "vue";
import { useWebhooks } from "@/queries/domains/useWebhooks";
import { useInstanceDataLogic } from "./useLogic";
import { Header } from "./components/Header";

const WebhooksDialog = defineAsyncComponent(() =>
  import("./components/WebhooksDialog").then((module) => module.WebhooksDialog),
);

const props = defineProps<{
  instance: Instance;
}>();
const emit = defineEmits<{
  hidePanel: [];
}>();

const { instance } = toRefs(props);

const {
  instanceHost,
  rawContent,
  isDirty,
  isUpdating,
  isCloning,
  isDeleting,
  isClearingLogs,
  isLocked,
  isSettingLocked,
  handleSave,
  handleEditorChange,
  handleDelete,
  handleClone,
  handleClearLogs,
  handleToggleLock,
  handleFileUpload,
  fileInputRef,
  triggerFileUpload,
  handleCopy,
  hostCopied,
  selectedWebhookIds,
  handleWebhookChange,
  showExpirationNotice,
  expirationText,
  expirationExact,
  isExtending,
  handleExtend,
  isGuest,
  canManageInstance,
  handleOpenBuilder,
  canOpenResponses,
  handleOpenResponses,
  isPublic,
  isSettingPublic,
  handleTogglePublic,
} = useInstanceDataLogic(instance);

const lockTooltip = computed(() => {
  if (isLocked.value) {
    return "Unlocking allows this instance to be deleted.";
  }
  return "Locking prevents accidental deletion. You can still edit and use the instance.";
});

const setFileInputRef = (el: Element | ComponentPublicInstance | null) => {
  fileInputRef.value = el instanceof HTMLInputElement ? el : null;
};

const showVisibility = computed(() => {
  return instance.value.ownerId !== GUEST_OWNER_ID;
});

useWebhooks({
  enabled: computed(() => canManageInstance.value && !isGuest.value),
});
const isWebhooksDialogVisible = ref(false);
const hasOpenedWebhooksDialog = ref(false);
const openWebhooksDialog = () => {
  hasOpenedWebhooksDialog.value = true;
  isWebhooksDialogVisible.value = true;
};
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-5 p-3 sm:gap-8 sm:p-4">
    <div class="flex flex-col gap-5 sm:gap-6">
      <Header
        :instance="instance"
        :can-manage-instance="canManageInstance"
        @hide-panel="emit('hidePanel')"
      />

      <div class="flex flex-col gap-2">
        <label
          for="instance-host-input"
          class="text-sm font-medium text-surface-700 dark:text-surface-300"
        >
          Hostname
        </label>
        <div class="flex gap-2">
          <InputText
            id="instance-host-input"
            :value="instanceHost"
            readonly
            size="small"
            aria-label="Interaction host"
            class="min-w-0 w-full bg-surface-50 font-mono text-sm dark:bg-surface-800"
          />
          <Button
            :icon="hostCopied ? 'pi pi-check' : 'pi pi-copy'"
            severity="secondary"
            outlined
            size="small"
            aria-label="Copy interaction host"
            @click="handleCopy"
          />
        </div>
        <p class="text-xs text-surface-600 dark:text-surface-400">
          Send HTTP, HTTPS, DNS, and SMTP requests to this host to see them
          appear in the logs.
        </p>
      </div>
    </div>

    <div class="flex min-h-[260px] flex-1 flex-col gap-3 lg:min-h-0">
      <div class="flex justify-between items-end">
        <div>
          <h3 class="font-semibold text-surface-900 dark:text-surface-0">
            Raw Response
          </h3>
          <p class="text-xs text-surface-600 dark:text-surface-400 mt-1">
            {{
              instance.routes.length > 0
                ? "Returned for every path without its own response."
                : "Customize the raw HTTP response returned by this instance."
            }}
          </p>
        </div>
      </div>

      <div
        class="mb-2 grid gap-2"
        :class="canOpenResponses ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'"
      >
        <input
          v-if="canManageInstance"
          :ref="setFileInputRef"
          type="file"
          class="hidden"
          accept=".txt,.json,.xml,.html"
          @change="handleFileUpload"
        />
        <Button
          v-if="canManageInstance"
          label="Upload"
          icon="pi pi-upload"
          severity="secondary"
          size="small"
          outlined
          class="min-w-0 justify-center"
          @click="triggerFileUpload"
        />
        <Button
          v-if="canManageInstance"
          label="Builder"
          icon="pi pi-wrench"
          severity="secondary"
          size="small"
          outlined
          class="min-w-0 justify-center"
          @click="handleOpenBuilder"
        />
        <Button
          v-if="canOpenResponses"
          label="Paths"
          icon="pi pi-sitemap"
          severity="secondary"
          size="small"
          outlined
          class="min-w-0 justify-center"
          @click="handleOpenResponses"
        />
        <Button
          v-if="canManageInstance"
          label="Save"
          icon="pi pi-save"
          size="small"
          outlined
          class="min-w-0 justify-center"
          :loading="isUpdating"
          :disabled="!isDirty || isUpdating"
          @click="handleSave"
        />
      </div>

      <div class="h-72 min-h-0 overflow-hidden rounded-md lg:h-auto lg:flex-1">
        <HttpEditor
          :model-value="rawContent"
          :is-dirty="isDirty"
          :readonly="!canManageInstance"
          syntax="response"
          @update:modelValue="handleEditorChange"
          @save="handleSave"
        />
      </div>
    </div>

    <div
      v-if="canManageInstance || showExpirationNotice"
      class="mt-auto flex flex-col gap-3"
    >
      <div
        v-if="showExpirationNotice"
        class="flex min-w-0 items-center gap-2 rounded-md bg-surface-50 px-2 py-1 text-xs dark:bg-surface-800 sm:px-3"
      >
        <i
          class="pi pi-clock text-[10px] text-surface-600 dark:text-surface-400"
          aria-hidden="true"
        />
        <span
          class="shrink-0 whitespace-nowrap text-surface-800 dark:text-surface-200"
        >
          {{ expirationText }}
        </span>
        <span
          v-if="expirationExact"
          class="flex-1 truncate text-surface-600 dark:text-surface-400"
        >
          {{ expirationExact }}
        </span>
        <Button
          v-if="!isGuest"
          icon="pi pi-refresh"
          severity="secondary"
          text
          rounded
          size="small"
          class="-mr-1 shrink-0 p-1!"
          aria-label="Extend expiration"
          v-tooltip.top="'Extend'"
          :loading="isExtending"
          @click="handleExtend"
        />
      </div>

      <div
        v-if="canManageInstance"
        class="grid grid-cols-2 gap-2 sm:grid-cols-3"
      >
        <Button
          label="Clone"
          icon="pi pi-clone"
          severity="secondary"
          outlined
          size="small"
          class="min-w-0 justify-center"
          :loading="isCloning"
          @click="handleClone"
        />
        <Button
          label="Clear Logs"
          icon="pi pi-ban"
          severity="secondary"
          outlined
          size="small"
          class="min-w-0 justify-center"
          :loading="isClearingLogs"
          @click="handleClearLogs"
        />
        <Button
          :label="isLocked ? 'Unlock' : 'Lock'"
          :icon="isLocked ? 'pi pi-lock-open' : 'pi pi-lock'"
          severity="secondary"
          outlined
          size="small"
          class="min-w-0 justify-center"
          :loading="isSettingLocked"
          @click="handleToggleLock"
          v-tooltip.top="lockTooltip"
        />
        <Button
          v-if="!isGuest"
          :label="
            selectedWebhookIds.length > 0
              ? `Webhooks (${selectedWebhookIds.length})`
              : 'Webhooks'
          "
          icon="pi pi-bell"
          severity="secondary"
          outlined
          size="small"
          class="min-w-0 justify-center"
          @click="openWebhooksDialog"
        />
        <Button
          v-if="showVisibility"
          :label="isPublic ? 'Make Private' : 'Make Public'"
          :icon="isPublic ? 'pi pi-eye-slash' : 'pi pi-globe'"
          severity="secondary"
          outlined
          size="small"
          class="min-w-0 justify-center"
          :loading="isSettingPublic"
          @click="handleTogglePublic"
          v-tooltip.top="
            isPublic
              ? 'Revoke public access to this instance'
              : 'Allow anyone with the ID to view details and logs of this instance'
          "
        />
        <Button
          label="Delete"
          icon="pi pi-trash"
          severity="danger"
          outlined
          size="small"
          class="min-w-0 justify-center"
          :loading="isDeleting"
          :disabled="isLocked"
          @click="handleDelete"
        />
      </div>
    </div>

    <WebhooksDialog
      v-if="hasOpenedWebhooksDialog && canManageInstance && !isGuest"
      v-model:visible="isWebhooksDialogVisible"
      :selected-ids="selectedWebhookIds"
      :is-updating="isUpdating"
      @change="handleWebhookChange"
    />
  </div>
</template>

<style scoped>
:deep(.p-button) {
  min-width: 0;
}

:deep(.p-button-label) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
