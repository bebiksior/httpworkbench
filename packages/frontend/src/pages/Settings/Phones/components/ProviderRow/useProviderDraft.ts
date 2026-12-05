import {
  phoneProviders,
  type PhoneProviderConfig,
  type PhoneProviderId,
} from "shared";
import { computed, ref, watch, type Ref } from "vue";

export const useProviderDraft = (
  providerId: Ref<PhoneProviderId>,
  config: Ref<PhoneProviderConfig | undefined>,
) => {
  const provider = computed(() => phoneProviders[providerId.value]);
  const isEditing = ref(false);
  const draft = ref<Record<string, string>>({});
  const baseline = ref<Record<string, string>>({});

  const resetDraft = () => {
    const next = Object.fromEntries(
      provider.value.fields.map((field) => [
        field.key,
        field.secret ? "" : (config.value?.credentials[field.key] ?? ""),
      ]),
    );
    baseline.value = { ...next };
    draft.value = next;
  };

  const isDraftDirty = () =>
    provider.value.fields.some(
      (field) =>
        (draft.value[field.key] ?? "") !== (baseline.value[field.key] ?? ""),
    );

  resetDraft();

  watch(config, (_next, previous) => {
    if (isEditing.value) {
      return;
    }
    if (previous === undefined && isDraftDirty()) {
      isEditing.value = true;
      return;
    }
    resetDraft();
  });

  const isEntering = computed(
    () => config.value === undefined || isEditing.value,
  );
  const canSave = computed(() =>
    provider.value.fields.every(
      (field) => (draft.value[field.key] ?? "").trim() !== "",
    ),
  );

  const startEditing = () => {
    resetDraft();
    isEditing.value = true;
  };

  const stopEditing = () => {
    isEditing.value = false;
    resetDraft();
  };

  return {
    provider,
    isEditing,
    draft,
    isEntering,
    canSave,
    startEditing,
    stopEditing,
  };
};
