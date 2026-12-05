import { describe, expect, test, vi } from "vitest";
import { moveFocusFromRemovedItem } from "./useRemovalFocus";

const link = () => ({ focus: vi.fn() });

const sibling = (target: ReturnType<typeof link> | null) => ({
  querySelector: vi.fn(() => target),
});

const listItem = ({
  next = null,
  previous = null,
  contains = () => false,
}: {
  next?: ReturnType<typeof sibling> | null;
  previous?: ReturnType<typeof sibling> | null;
  contains?: (node: unknown) => boolean;
}) =>
  ({
    nextElementSibling: next,
    previousElementSibling: previous,
    contains,
  }) as unknown as Element;

const body = {} as HTMLElement;

describe("moveFocusFromRemovedItem", () => {
  test("focuses the next card's link when focus fell to the body", () => {
    const nextLink = link();
    const previousLink = link();
    const item = listItem({
      next: sibling(nextLink),
      previous: sibling(previousLink),
    });

    moveFocusFromRemovedItem(item, { activeElement: body, body });

    expect(nextLink.focus).toHaveBeenCalledTimes(1);
    expect(previousLink.focus).not.toHaveBeenCalled();
  });

  test("falls back to the previous card for the last item", () => {
    const previousLink = link();
    const item = listItem({ previous: sibling(previousLink) });

    moveFocusFromRemovedItem(item, { activeElement: body, body });

    expect(previousLink.focus).toHaveBeenCalledTimes(1);
  });

  test("moves focus that is still inside the removed card", () => {
    const nextLink = link();
    const button = {} as Element;
    const item = listItem({
      next: sibling(nextLink),
      contains: (node) => node === button,
    });

    moveFocusFromRemovedItem(item, { activeElement: button, body });

    expect(nextLink.focus).toHaveBeenCalledTimes(1);
  });

  test("leaves focus elsewhere on the page alone", () => {
    const nextLink = link();
    const search = {} as Element;
    const item = listItem({ next: sibling(nextLink) });

    moveFocusFromRemovedItem(item, { activeElement: search, body });

    expect(nextLink.focus).not.toHaveBeenCalled();
  });

  test("does nothing for the only card", () => {
    expect(() =>
      moveFocusFromRemovedItem(listItem({}), { activeElement: body, body }),
    ).not.toThrow();
  });
});
