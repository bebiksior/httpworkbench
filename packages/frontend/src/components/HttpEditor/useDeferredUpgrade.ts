import { useEventListener } from "@vueuse/core";
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import { onSettledInView } from "./onSettledInView";

const hasSelectionInside = (element: HTMLElement) => {
  const selection = document.getSelection();
  return (
    selection !== null &&
    !selection.isCollapsed &&
    selection.containsNode(element, true)
  );
};

export const useDeferredUpgrade = (
  root: Ref<HTMLElement | undefined>,
  upgrade: () => void,
) => {
  const isWaitingForSelection = ref(false);

  const settled = () => {
    const element = root.value;
    if (element === undefined) {
      return;
    }
    if (hasSelectionInside(element)) {
      isWaitingForSelection.value = true;
      return;
    }
    upgrade();
  };

  useEventListener(
    () => (isWaitingForSelection.value ? document : undefined),
    "selectionchange",
    () => {
      const element = root.value;
      if (element !== undefined && !hasSelectionInside(element)) {
        isWaitingForSelection.value = false;
        upgrade();
      }
    },
  );

  let stopObserving: (() => void) | undefined;
  onMounted(() => {
    const element = root.value;
    if (element === undefined) {
      return;
    }
    stopObserving = onSettledInView(element, settled, () => {
      isWaitingForSelection.value = false;
    });
  });
  onBeforeUnmount(() => stopObserving?.());

  return { isWaitingForSelection };
};
