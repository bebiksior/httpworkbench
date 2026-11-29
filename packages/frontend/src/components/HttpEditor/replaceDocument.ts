import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";

const clipSelection = (selection: EditorSelection, length: number) =>
  EditorSelection.create(
    selection.ranges.map((range) =>
      EditorSelection.range(
        Math.min(range.anchor, length),
        Math.min(range.head, length),
      ),
    ),
    selection.mainIndex,
  );

// Positions count a CRLF pair as one, so compare and clip against the
// converted text rather than the string.
export const replaceDocument = (
  state: EditorState,
  value: string,
  keepSelection: boolean,
): TransactionSpec | undefined => {
  const doc = state.toText(value);
  if (doc.eq(state.doc)) {
    return undefined;
  }
  return {
    changes: { from: 0, to: state.doc.length, insert: doc },
    selection: keepSelection
      ? clipSelection(state.selection, doc.length)
      : undefined,
    // Otherwise undo merges it with typing just before it.
    annotations: isolateHistory.of("full"),
  };
};
