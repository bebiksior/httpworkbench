import { StateField, Transaction } from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType } from "@codemirror/view";
import { getInlineHint, type InlineHint } from "./inlineHint";

class InlineHintWidget extends WidgetType {
  private readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }

  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-inline-hint";
    span.textContent = this.text;
    return span;
  }
}

const hintField = StateField.define<InlineHint | undefined>({
  create: getInlineHint,
  update: (hint, transaction) =>
    transaction.docChanged || transaction.selection !== undefined
      ? getInlineHint(transaction.state)
      : hint,
  provide: (field) =>
    EditorView.decorations.from(field, (hint) => {
      if (hint === undefined) return Decoration.none;
      const widget = new InlineHintWidget(hint.displayText);
      return Decoration.set(
        Decoration.widget({ widget, side: 1 }).range(hint.cursor),
      );
    }),
});

const acceptHint = (view: EditorView) => {
  const hint = view.state.field(hintField);
  if (hint === undefined) return false;
  const { from, to, insert } = hint;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    annotations: Transaction.userEvent.of("input.complete"),
  });
  return true;
};

export const httpHintExtensions = [
  hintField,
  keymap.of([{ key: "Tab", run: acceptHint }]),
];
