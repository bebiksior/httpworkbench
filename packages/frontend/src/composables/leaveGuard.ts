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
  return (to: { fullPath: string }, next: (allow?: false) => void) => {
    if (!isDirty()) {
      next();
      return;
    }

    next(false);
    confirmLeave(() => {
      markClean();
      navigate(to.fullPath);
    });
  };
};
