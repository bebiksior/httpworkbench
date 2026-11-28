import type { Instance } from "shared";
import { nextTick, ref, watch, type Ref, type ShallowRef } from "vue";
import { useNotify } from "@/composables";
import { useRenameInstance } from "@/queries/domains/useInstances";

export const useLabelEditor = (
  instance: Ref<Instance>,
  canManageInstance: Ref<boolean>,
  labelInput: Readonly<ShallowRef<HTMLInputElement | null>>,
) => {
  const notify = useNotify();
  const { mutateAsync: renameInstanceMutation } = useRenameInstance();

  const isEditingLabel = ref(false);
  const editLabel = ref("");
  const isSavingLabel = ref(false);

  watch(isEditingLabel, (editing) => {
    if (editing) {
      nextTick(() => {
        labelInput.value?.focus();
        labelInput.value?.select();
      });
    }
  });

  const startEditingLabel = () => {
    if (!canManageInstance.value) {
      return;
    }

    editLabel.value = instance.value.label ?? "";
    isEditingLabel.value = true;
  };

  const cancelEditingLabel = () => {
    isEditingLabel.value = false;
    editLabel.value = "";
  };

  watch(() => instance.value.id, cancelEditingLabel);

  const saveLabel = async () => {
    if (isSavingLabel.value || !isEditingLabel.value) {
      return;
    }

    const newLabel = editLabel.value.trim();
    const currentLabel = instance.value.label ?? "";

    if (newLabel === currentLabel) {
      cancelEditingLabel();
      return;
    }

    isSavingLabel.value = true;
    try {
      await renameInstanceMutation({
        id: instance.value.id,
        input: { label: newLabel || undefined },
      });
      isEditingLabel.value = false;
      notify.success("Instance renamed");
    } catch (e) {
      notify.error("Failed to rename instance", e);
    } finally {
      isSavingLabel.value = false;
    }
  };

  const handleLabelKeydown = async (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      await saveLabel();
    } else if (event.key === "Escape") {
      cancelEditingLabel();
    }
  };

  return {
    isEditingLabel,
    editLabel,
    startEditingLabel,
    saveLabel,
    handleLabelKeydown,
  };
};
