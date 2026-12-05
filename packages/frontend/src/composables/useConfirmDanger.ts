import type { ConfirmationOptions } from "primevue/confirmationoptions";
import { useConfirm } from "primevue/useconfirm";

export const useConfirmDanger = () => {
  const confirm = useConfirm();
  return {
    require: (options: ConfirmationOptions) =>
      confirm.require({ defaultFocus: "reject", ...options }),
    close: () => confirm.close(),
  };
};
