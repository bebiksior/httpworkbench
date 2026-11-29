import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { replaceDocument } from "./replaceDocument";

const apply = (state: EditorState, value: string, keepSelection = true) => {
  const spec = replaceDocument(state, value, keepSelection);
  return spec === undefined ? state : state.update(spec).state;
};

describe("replaceDocument", () => {
  test("keeps the cursor inside a shorter CRLF document", () => {
    const doc = "HTTP/1.1 200 OK\nContent-Type: text/plain\n\n".padEnd(60, "x");
    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
    });
    const value = "HTTP/1.1 200 OK\r\nA: b\r\nC: d\r\nE: f\r\n\r\nshort body";

    const next = apply(state, value);

    expect(next.doc.toString()).toBe(value.replaceAll("\r\n", "\n"));
    expect(next.selection.main.head).toBe(next.doc.length);
  });

  test("leaves the document alone when only its line breaks differ", () => {
    const state = EditorState.create({
      doc: "HTTP/1.1 200 OK\n\nbody",
      selection: EditorSelection.cursor(3),
    });

    expect(
      replaceDocument(state, "HTTP/1.1 200 OK\r\n\r\nbody", true),
    ).toBeUndefined();
  });

  test("undoes an outside replacement separately from the typing before it", () => {
    let state = EditorState.create({ doc: "first", extensions: history() });
    state = state.update({
      changes: { from: 5, insert: "!" },
      userEvent: "input.type",
    }).state;
    state = apply(state, "second\r\nresponse", false);

    undo({ state, dispatch: (transaction) => (state = transaction.state) });

    expect(state.doc.toString()).toBe("first!");
  });
});
