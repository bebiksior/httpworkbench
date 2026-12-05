import { createRenderer, type App } from "vue";

const renderer = createRenderer<Record<string, never>, Record<string, never>>({
  patchProp: () => undefined,
  insert: () => undefined,
  remove: () => undefined,
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => undefined,
  setElementText: () => undefined,
  parentNode: () => null,
  nextSibling: () => null,
});

export const mountComposable = <T>(
  setup: () => T,
  configure?: (app: App) => void,
) => {
  let result: T | undefined;
  const app = renderer.createApp({
    setup() {
      result = setup();
      return () => null;
    },
  });
  configure?.(app);
  app.mount({});
  if (result === undefined) {
    throw new Error("Composable setup returned no result");
  }
  return { app, result };
};
