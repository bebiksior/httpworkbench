import type { EditorState } from "@codemirror/state";

const isInHeaderSection = (state: EditorState, lineNumber: number): boolean => {
  for (let i = 2; i < lineNumber; i++) {
    const line = state.doc.line(i);
    if (line.text.trim() === "") {
      return false;
    }
  }
  return true;
};

export const getHeaderHintContext = (state: EditorState) => {
  if (state.selection.ranges.length !== 1 || !state.selection.main.empty) {
    return undefined;
  }

  const cursor = state.selection.main.head;
  const line = state.doc.lineAt(cursor);
  if (line.number === 1 || !isInHeaderSection(state, line.number)) {
    return undefined;
  }
  if (state.doc.sliceString(cursor, line.to).trim() !== "") {
    return undefined;
  }

  return { cursor, line };
};
