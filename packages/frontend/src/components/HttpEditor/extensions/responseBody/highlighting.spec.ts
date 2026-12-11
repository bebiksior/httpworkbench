import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { describe, expect, test } from "vitest";
import { editorLanguages } from "../../language";

const createState = (doc: string) =>
  EditorState.create({ doc, extensions: [basicSetup, editorLanguages.http] });

const tokens = (state: EditorState) => {
  const result: { text: string; classes: string }[] = [];
  for (const marks of state.facet(EditorView.decorations)) {
    if (typeof marks === "function") continue;
    marks.between(0, state.doc.length, (from, to, mark) => {
      result.push({ text: state.sliceDoc(from, to), classes: mark.spec.class });
    });
  }
  return result;
};

describe("response body highlighting", () => {
  test("updates the marked text and offsets when the content type changes", () => {
    const json = createState(
      'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}',
    );
    expect(tokens(json)).toContainEqual({
      text: '"ok"',
      classes: expect.stringContaining("tok-propertyName"),
    });

    const html = json.update({
      changes: {
        from: 0,
        to: json.doc.length,
        insert:
          "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<div>Hello</div>",
      },
    }).state;
    expect(tokens(html)).toContainEqual({
      text: "div",
      classes: expect.stringContaining("tok-typeName"),
    });
    const headers = html.update({
      changes: { from: html.doc.line(2).to, to: html.doc.length },
    }).state;
    expect(tokens(headers)).toEqual([]);
  });

  test.each([
    ['{"ok":true}', "tok-propertyName"],
    ["<div>Hello</div>", "tok-typeName"],
    ['Content-Type: application/json\r\n\r\n{"ok": }', "tok-propertyName"],
    ["Content-Type: text/html\r\n\r\n<div><span>Hello", "tok-typeName"],
  ])("highlights body-only or incomplete content in %s", (raw, token) => {
    expect(
      tokens(createState(raw)).some(({ classes }) => classes.includes(token)),
    ).toBe(true);
  });
});
