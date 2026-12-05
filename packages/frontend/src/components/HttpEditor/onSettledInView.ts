const SETTLE_MS = 150;

const callbacks = new Map<
  Element,
  { onSettled: () => void; onLeave?: () => void }
>();
const timers = new Map<Element, number>();
let observer: IntersectionObserver | undefined;

const clearTimer = (element: Element) => {
  window.clearTimeout(timers.get(element));
  timers.delete(element);
};

const handleEntries = (entries: IntersectionObserverEntry[]) => {
  for (const { target, isIntersecting } of entries) {
    clearTimer(target);
    if (!isIntersecting) {
      callbacks.get(target)?.onLeave?.();
      continue;
    }
    timers.set(
      target,
      window.setTimeout(() => {
        timers.delete(target);
        callbacks.get(target)?.onSettled();
      }, SETTLE_MS),
    );
  }
};

export const onSettledInView = (
  element: Element,
  onSettled: () => void,
  onLeave?: () => void,
) => {
  observer ??= new IntersectionObserver(handleEntries);
  callbacks.set(element, { onSettled, onLeave });
  observer.observe(element);
  return () => {
    observer?.unobserve(element);
    callbacks.delete(element);
    clearTimer(element);
  };
};
