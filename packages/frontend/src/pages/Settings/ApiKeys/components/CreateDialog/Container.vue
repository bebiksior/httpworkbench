<script setup lang="ts">
import { useClipboard } from "@vueuse/core";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { computed, ref, watch } from "vue";
import type { ApiKeyScope, CreatedApiKey } from "shared";
import { useCreateApiKey } from "@/queries/domains/useApiKeys";
import { getErrorMessage } from "@/utils/error";
import { scopeOptions } from "../../scopes";

const visible = defineModel<boolean>("visible", { required: true });

const createApiKeyMutation = useCreateApiKey();

const name = ref("");
const selectedScopes = ref<ApiKeyScope[]>(
  scopeOptions.map((scope) => scope.value),
);
const createdApiKey = ref<CreatedApiKey | undefined>(undefined);
const copiedKeyId = ref<string | undefined>(undefined);
const { copy, copied } = useClipboard({ legacy: true });

const isCurrentKeyCopied = computed(
  () =>
    copied.value &&
    createdApiKey.value !== undefined &&
    copiedKeyId.value === createdApiKey.value.apiKey.id,
);

watch(visible, (isVisible) => {
  if (!isVisible) {
    name.value = "";
    selectedScopes.value = scopeOptions.map((scope) => scope.value);
    createdApiKey.value = undefined;
    copiedKeyId.value = undefined;
    createApiKeyMutation.reset();
  }
});

const canCreate = computed(
  () => name.value.trim() !== "" && selectedScopes.value.length > 0,
);

const createApiKey = () => {
  if (!canCreate.value) {
    return;
  }

  createApiKeyMutation.mutate(
    {
      name: name.value.trim(),
      scopes: selectedScopes.value,
    },
    {
      onSuccess: (created) => {
        copiedKeyId.value = undefined;
        createdApiKey.value = created;
      },
    },
  );
};

const copyCreatedKey = async () => {
  const key = createdApiKey.value;
  if (key === undefined) {
    return;
  }
  await copy(key.secret);
  if (copied.value && createdApiKey.value?.apiKey.id === key.apiKey.id) {
    copiedKeyId.value = key.apiKey.id;
  }
};
</script>

<template>
  <Dialog
    v-model:visible="visible"
    header="Create API Key"
    :style="{ width: 'min(560px, calc(100vw - 2rem))' }"
    modal
  >
    <div class="flex flex-col gap-4">
      <Message
        v-if="createdApiKey !== undefined"
        severity="success"
        :closable="false"
      >
        Copy this key now. It will not be shown again.
      </Message>

      <div v-if="createdApiKey !== undefined" class="flex flex-col gap-3">
        <InputText
          :model-value="createdApiKey.secret"
          readonly
          aria-label="New API key"
          class="w-full font-mono"
        />
        <div class="flex flex-col gap-2 sm:flex-row">
          <Button
            :label="isCurrentKeyCopied ? 'Copied' : 'Copy Key'"
            :icon="isCurrentKeyCopied ? 'pi pi-check' : 'pi pi-copy'"
            class="flex-1"
            @click="copyCreatedKey"
          />
          <Button
            label="Done"
            icon="pi pi-check"
            severity="secondary"
            outlined
            class="flex-1"
            @click="visible = false"
          />
        </div>
      </div>

      <form v-else class="flex flex-col gap-4" @submit.prevent="createApiKey">
        <Message
          v-if="createApiKeyMutation.isError.value"
          severity="error"
          :closable="true"
          @close="createApiKeyMutation.reset()"
        >
          {{
            createApiKeyMutation.error.value === null
              ? "Failed to create API key"
              : getErrorMessage(createApiKeyMutation.error.value)
          }}
        </Message>

        <div class="flex flex-col gap-2">
          <label
            for="api-key-name"
            class="text-sm font-medium text-surface-700 dark:text-surface-300"
          >
            Name
          </label>
          <InputText
            id="api-key-name"
            v-model="name"
            autofocus
            placeholder="Claude Desktop"
            class="w-full"
          />
        </div>

        <div class="flex flex-col gap-3">
          <span
            class="text-sm font-medium text-surface-700 dark:text-surface-300"
          >
            Scopes
          </span>
          <label
            v-for="scope in scopeOptions"
            :key="scope.value"
            class="flex items-center gap-2 text-sm text-surface-600 dark:text-surface-300"
          >
            <Checkbox
              v-model="selectedScopes"
              :input-id="scope.value"
              :value="scope.value"
            />
            <span>{{ scope.label }}</span>
          </label>
        </div>

        <Button
          type="submit"
          label="Create API Key"
          icon="pi pi-key"
          :loading="createApiKeyMutation.isPending.value"
          :disabled="!canCreate"
        />
      </form>
    </div>
  </Dialog>
</template>
