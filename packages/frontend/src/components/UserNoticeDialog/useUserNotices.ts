import { MAX_USER_NOTICE_ACK_IDS, type UserNotice } from "shared";
import {
  onScopeDispose,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from "vue";
import { userNoticesApi } from "@/api/domains/userNotices";
import { useNotify } from "@/composables";

export const useUserNotices = (isActive: MaybeRefOrGetter<boolean>) => {
  const notify = useNotify();
  const visible = ref(false);
  const notices = ref<UserNotice[]>([]);
  const isDismissing = ref(false);

  let sessionVersion = 0;

  onScopeDispose(() => {
    sessionVersion += 1;
  });

  const clear = () => {
    sessionVersion += 1;
    visible.value = false;
    notices.value = [];
    isDismissing.value = false;
  };

  const load = async () => {
    const version = ++sessionVersion;
    isDismissing.value = false;
    const list = await userNoticesApi.getPending().catch(() => []);
    if (version === sessionVersion) {
      notices.value = list;
      visible.value = list.length > 0;
    }
  };

  watch(
    () => toValue(isActive),
    (active) => (active ? load() : clear()),
    { immediate: true },
  );

  const dismiss = async () => {
    if (isDismissing.value) {
      return;
    }
    const ids = notices.value.map((notice) => notice.id);
    if (ids.length === 0) {
      visible.value = false;
      return;
    }

    const version = sessionVersion;
    isDismissing.value = true;
    try {
      for (
        let offset = 0;
        offset < ids.length;
        offset += MAX_USER_NOTICE_ACK_IDS
      ) {
        const batch = ids.slice(offset, offset + MAX_USER_NOTICE_ACK_IDS);
        await userNoticesApi.acknowledge(batch);
        if (version !== sessionVersion) {
          return;
        }
        const acknowledged = new Set(batch);
        notices.value = notices.value.filter(
          (notice) => !acknowledged.has(notice.id),
        );
      }
      if (version === sessionVersion) {
        visible.value = notices.value.length > 0;
      }
    } catch (err) {
      if (version === sessionVersion) {
        notify.error("Failed to dismiss notices", err);
      }
    } finally {
      if (version === sessionVersion) {
        isDismissing.value = false;
      }
    }
  };

  return { visible, notices, isDismissing, dismiss };
};
