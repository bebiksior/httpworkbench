import type { Instance } from "shared";
import { computed, type Ref } from "vue";
import { useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { useClipboard } from "@vueuse/core";
import {
  useCanEditResponses,
  useCanManageInstance,
  useUnsavedChanges,
} from "@/composables";
import { config } from "@/config";
import { useAuthStore } from "@/stores/auth";
import { useInstanceActions } from "./useInstanceActions";
import { useInstanceEditor } from "./useInstanceEditor";
import { useInstanceExpiration } from "./useInstanceExpiration";

export const useInstanceDataLogic = (instance: Ref<Instance>) => {
  const router = useRouter();
  const { isGuest } = storeToRefs(useAuthStore());
  const canManageInstance = useCanManageInstance(instance);
  const canOpenResponses = useCanEditResponses(instance);

  const editor = useInstanceEditor(instance, canManageInstance);
  useUnsavedChanges({
    isDirty: editor.isDirty,
    discard: editor.discard,
    save: () => (editor.isDirty.value ? editor.handleSave() : undefined),
  });

  const instanceHost = computed(() =>
    config.getInstanceHost(instance.value.id),
  );
  const { copy, copied: hostCopied } = useClipboard({
    copiedDuring: 1200,
    legacy: true,
  });
  const handleCopy = () => copy(instanceHost.value);

  const handleOpenBuilder = () => {
    if (!canManageInstance.value) {
      return;
    }
    router.push({ name: "pocBuilder", params: { id: instance.value.id } });
  };

  const handleOpenResponses = () => {
    if (!canOpenResponses.value) {
      return;
    }
    void router.push({
      name: "instanceResponses",
      params: { id: instance.value.id },
    });
  };

  return {
    instanceHost,
    ...editor,
    ...useInstanceActions(instance, canManageInstance, editor.discard),
    ...useInstanceExpiration(instance),
    canManageInstance,
    isGuest,
    handleCopy,
    hostCopied,
    handleOpenBuilder,
    canOpenResponses,
    handleOpenResponses,
  };
};
