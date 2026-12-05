import type { EditorState } from "@codemirror/state";
import { responseHeaderNames } from "./responseHeaders";
import { createInlineHint } from "./inlineHint";
import type { InlineHintSuggestion } from "./inlineHint";
import { getHeaderHintContext } from "./headerSection";

const getSuggestion = (
  state: EditorState,
): InlineHintSuggestion | undefined => {
  const context = getHeaderHintContext(state);
  if (context === undefined) {
    return undefined;
  }
  const { cursor, line } = context;

  if (line.text.includes(":")) {
    return undefined;
  }

  const leadingWhitespaceLength = line.text.match(/^\s*/)?.[0].length ?? 0;
  const nameStart = line.from + leadingWhitespaceLength;
  if (cursor <= nameStart) {
    return undefined;
  }

  const typed = state.doc.sliceString(nameStart, cursor);
  const typedLower = typed.toLowerCase();
  const header = responseHeaderNames.find((candidate) =>
    candidate.toLowerCase().startsWith(typedLower),
  );
  if (header === undefined) {
    return undefined;
  }

  const insert = `${header}: `;
  if (typed.length >= insert.length) {
    return undefined;
  }

  return {
    cursor,
    replaceFrom: nameStart,
    replaceTo: cursor,
    insert,
    displayText: insert.slice(typed.length),
  };
};

export const responseHeaderNameHint = createInlineHint({ getSuggestion });
