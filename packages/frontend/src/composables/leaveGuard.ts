import type { RouteLocationRaw } from "vue-router";

type LeaveGuardOptions = {
  isDirty: () => boolean;
  markClean: () => void;
  confirmLeave: (accept: () => void) => void;
  navigate: (target: RouteLocationRaw) => void;
};

export const createLeaveGuard = ({
  isDirty,
  markClean,
  confirmLeave,
  navigate,
}: LeaveGuardOptions) => {
  return (to: { fullPath: string }) => {
    if (!isDirty()) {
      return true;
    }

    confirmLeave(() => {
      markClean();
      navigate(to.fullPath);
    });
    return false;
  };
};
