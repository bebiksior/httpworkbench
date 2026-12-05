import { onBeforeUnmount, type ShallowRef } from "vue";

export const moveFocusFromRemovedItem = (
  item: Element,
  { activeElement, body }: Pick<Document, "activeElement" | "body">,
) => {
  if (activeElement !== body && !item.contains(activeElement)) {
    return;
  }
  const neighbour = item.nextElementSibling ?? item.previousElementSibling;
  neighbour?.querySelector<HTMLElement>("a[href]")?.focus();
};

// A disabled delete button drops focus to the body before its card unmounts.
export const useRemovalFocus = (
  card: Readonly<ShallowRef<HTMLElement | null>>,
) => {
  let isRemoving = false;

  onBeforeUnmount(() => {
    const item = card.value?.closest("li");
    if (isRemoving && item !== null && item !== undefined) {
      moveFocusFromRemovedItem(item, document);
    }
  });

  return {
    markRemoving: () => {
      isRemoving = true;
    },
    cancelRemoving: () => {
      isRemoving = false;
    },
  };
};
