import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import { getInlineHint } from "./inlineHint";

test("completes the status and headers without consuming other lines or suggesting in the body", () => {
  let state = EditorState.create({
    doc: "HTTP/1.1 404   no\r\n  content-t\r\nContent-Type:  app\r\n\r\ncontent-t",
  });

  const complete = (number: number) => {
    const line = state.doc.line(number);
    state = state.update({ selection: { anchor: line.to } }).state;
    const hint = getInlineHint(state);
    if (hint !== undefined) {
      const { from, to, insert } = hint;
      state = state.update({ changes: { from, to, insert } }).state;
    }
    return hint?.displayText;
  };

  expect(complete(1)).toBe("t Found");
  expect(complete(2)).toBe("ype: ");
  expect(complete(3)).toBe("lication/json");
  expect(complete(5)).toBeUndefined();
  expect(state.doc.toString()).toBe(
    "HTTP/1.1 404 Not Found\n  Content-Type: \nContent-Type:  application/json\n\ncontent-t",
  );
});

test("does not replace a selection or text after the cursor", () => {
  const state = EditorState.create({ doc: "HTTP/2 200\nContent-Type" });
  const { from, to } = state.doc.line(2);
  const anchor = from + 4;
  for (const head of [anchor, to]) {
    expect(
      getInlineHint(state.update({ selection: { anchor, head } }).state),
    ).toBeUndefined();
  }
});
