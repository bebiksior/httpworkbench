import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

type Sizing = {
  autoHeight: boolean;
  maxHeight?: string;
  height?: string;
};

// Every EditorView.theme call adds new CSS rules to the page that are never
// removed, so each distinct sizing gets one theme shared by all editors.
const themes = new Map<string, Extension>();

const createTheme = ({ autoHeight, maxHeight, height }: Sizing) => {
  if (height !== undefined) {
    return EditorView.theme({
      "&": { height },
      ".cm-scroller": { overflow: "auto" },
    });
  }
  return EditorView.theme({
    "&": {
      height: autoHeight ? "auto" : "100%",
      minHeight: autoHeight ? "50px" : "200px",
      ...(maxHeight === undefined ? {} : { maxHeight }),
    },
    ...(maxHeight === undefined
      ? {}
      : { ".cm-scroller": { overflow: "auto" } }),
  });
};

export const sizingTheme = (sizing: Sizing) => {
  const key = JSON.stringify(sizing);
  let theme = themes.get(key);
  if (theme === undefined) {
    theme = createTheme(sizing);
    themes.set(key, theme);
  }
  return theme;
};
