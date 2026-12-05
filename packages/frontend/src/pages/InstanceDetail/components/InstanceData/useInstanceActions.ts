import type { Instance } from "shared";
import { computed, type Ref } from "vue";
import { useRouter } from "vue-router";
import { useConfirmInline, useNotify } from "@/composables";
import {
  useClearLogs,
  useCloneInstance,
  useDeleteInstance,
  useExtendInstance,
  useSetInstanceLocked,
  useSetInstancePublic,
} from "@/queries/domains/useInstances";

export const useInstanceActions = (
  instance: Ref<Instance>,
  canManageInstance: Ref<boolean>,
  onDeleted: () => void,
) => {
  const notify = useNotify();
  const confirmInline = useConfirmInline();
  const router = useRouter();
  const { mutateAsync: deleteInstanceMutation, isPending: isDeleting } =
    useDeleteInstance();
  const { mutateAsync: cloneInstanceMutation, isPending: isCloning } =
    useCloneInstance();
  const { mutateAsync: clearLogsMutation, isPending: isClearingLogs } =
    useClearLogs();
  const { mutateAsync: extendInstanceMutation, isPending: isExtending } =
    useExtendInstance();
  const { mutateAsync: setInstanceLockedMutation, isPending: isSettingLocked } =
    useSetInstanceLocked();
  const { mutateAsync: setInstancePublicMutation, isPending: isSettingPublic } =
    useSetInstancePublic();

  const isLocked = computed(() => instance.value.locked);
  const isPublic = computed(() => instance.value.public);

  const handleDelete = (event: Event) => {
    if (!canManageInstance.value) {
      return;
    }
    if (isLocked.value) {
      notify.error("Instance is locked");
      return;
    }
    confirmInline(event, {
      message: "Delete this instance and all its logs?",
      acceptLabel: "Delete",
      accept: async () => {
        try {
          await deleteInstanceMutation(instance.value.id);
          onDeleted();
          router.push("/");
        } catch (e) {
          notify.error("Delete failed", e);
        }
      },
    });
  };

  const handleClone = async () => {
    if (!canManageInstance.value) {
      return;
    }
    try {
      const cloned = await cloneInstanceMutation(instance.value);
      notify.success("Instance cloned");
      await router.push({
        name: "instanceDetail",
        params: { id: cloned.id },
      });
    } catch (e) {
      notify.error("Failed to clone instance", e);
    }
  };

  const handleToggleLock = async () => {
    if (!canManageInstance.value) {
      return;
    }
    const nextLocked = !isLocked.value;
    try {
      await setInstanceLockedMutation({
        id: instance.value.id,
        locked: nextLocked,
      });
      notify.success(nextLocked ? "Instance locked" : "Instance unlocked");
    } catch (e) {
      notify.error("Failed to update lock", e);
    }
  };

  const handleClearLogs = (event: Event) => {
    if (!canManageInstance.value) {
      return;
    }
    confirmInline(event, {
      message: "Clear all logs for this instance?",
      acceptLabel: "Clear logs",
      accept: async () => {
        try {
          await clearLogsMutation(instance.value.id);
        } catch (e) {
          notify.error("Failed to clear logs", e);
        }
      },
    });
  };

  const handleExtend = async () => {
    if (!canManageInstance.value) {
      return;
    }
    try {
      await extendInstanceMutation(instance.value.id);
      notify.success("Instance extended");
    } catch (e) {
      notify.error("Failed to extend instance", e);
    }
  };

  const handleTogglePublic = async () => {
    if (!canManageInstance.value) {
      return;
    }
    const nextPublic = !isPublic.value;
    try {
      await setInstancePublicMutation({
        id: instance.value.id,
        isPublic: nextPublic,
      });
      notify.success(
        nextPublic ? "Instance is now public" : "Instance is now private",
      );
    } catch (e) {
      notify.error("Failed to update visibility", e);
    }
  };

  return {
    isCloning,
    isDeleting,
    isClearingLogs,
    isExtending,
    isLocked,
    isPublic,
    isSettingLocked,
    isSettingPublic,
    handleDelete,
    handleClone,
    handleClearLogs,
    handleToggleLock,
    handleTogglePublic,
    handleExtend,
  };
};
