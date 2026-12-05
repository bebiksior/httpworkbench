import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { expect, test } from "vitest";
import { readonlyEditorExtensions } from "./readonly";

test("keeps readonly editors keyboard-focusable", () => {
  const state = EditorState.create({ extensions: readonlyEditorExtensions });

  expect(state.readOnly).toBe(true);
  expect(state.facet(EditorView.editable)).toBe(false);
  expect(state.facet(EditorView.contentAttributes)).toContainEqual({
    tabindex: "0",
    "aria-readonly": "true",
  });
});
