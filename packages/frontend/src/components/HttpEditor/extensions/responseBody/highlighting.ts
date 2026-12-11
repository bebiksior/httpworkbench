import { htmlLanguage } from "@codemirror/lang-html";
import { jsonLanguage } from "@codemirror/lang-json";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { getResponseBodySyntaxSource } from "@/utils/httpResponse";

export const responseBodyHighlighting = EditorView.decorations.compute(
  ["doc"],
  ({ doc }) => {
    const source = getResponseBodySyntaxSource(doc.toString());
    if (source === undefined) {
      return Decoration.none;
    }

    const { syntax, body, bodyStart } = source;
    const language = syntax === "html" ? htmlLanguage : jsonLanguage;
    const builder = new RangeSetBuilder<Decoration>();
    highlightTree(
      language.parser.parse(body),
      classHighlighter,
      (from, to, classes) => {
        builder.add(
          bodyStart + from,
          bodyStart + to,
          Decoration.mark({ class: `cm-response-body-${syntax} ${classes}` }),
        );
      },
    );
    return builder.finish();
  },
);
