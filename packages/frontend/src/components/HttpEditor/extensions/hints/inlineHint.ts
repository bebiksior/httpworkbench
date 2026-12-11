import type { EditorState, Line } from "@codemirror/state";
import { contentTypeValues, responseHeaderNames } from "./responseHeaders";
import { statusCodeLabels } from "./statusCodeLabels";

export type InlineHint = {
  cursor: number;
  from: number;
  to: number;
  insert: string;
  displayText: string;
};

const statusHint = (line: Line, cursor: number): InlineHint | undefined => {
  const match = /^HTTP\/\d+(?:\.\d+)?\s+(\d{3})/i.exec(line.text);
  if (match?.[1] === undefined) return undefined;
  const label = statusCodeLabels[match[1]];
  if (label === undefined) return undefined;

  const from = match[0].length;
  const start = line.to - line.text.slice(from).trimStart().length;
  if (cursor < start) return undefined;
  const typed = line.text.slice(start, cursor);
  if (
    typed.length >= label.length ||
    !label.toLowerCase().startsWith(typed.toLowerCase())
  ) {
    return undefined;
  }
  const insert = ` ${label}`;
  return {
    cursor,
    from,
    to: line.to,
    insert,
    displayText: cursor === from ? insert : label.slice(typed.length),
  };
};

const headerHint = (line: Line, cursor: number): InlineHint | undefined => {
  const colon = line.text.indexOf(":");
  if (
    colon !== -1 &&
    line.text.slice(0, colon).trim().toLowerCase() !== "content-type"
  ) {
    return undefined;
  }

  const from = line.to - line.text.slice(colon + 1).trimStart().length;
  if (cursor <= from) return undefined;
  const typed = line.text
    .slice(from - line.from, cursor - line.from)
    .toLowerCase();
  const candidates = colon === -1 ? responseHeaderNames : contentTypeValues;
  const match = candidates.find((candidate) =>
    candidate.toLowerCase().startsWith(typed),
  );
  if (match === undefined) return undefined;
  const insert = colon === -1 ? `${match}: ` : match;
  if (typed.length >= insert.length) return undefined;

  return {
    cursor,
    from,
    to: cursor,
    insert,
    displayText: insert.slice(typed.length),
  };
};

export const getInlineHint = ({
  selection,
  doc,
}: EditorState): InlineHint | undefined => {
  if (selection.ranges.length !== 1 || !selection.main.empty) return undefined;
  const cursor = selection.main.head;
  const line = doc.lineAt(cursor);
  if (line.text.slice(cursor - line.from).trim() !== "") return undefined;
  if (line.number === 1) return statusHint(line, cursor);

  for (let n = 2; n < line.number; n++) {
    if (doc.line(n).text.trim() === "") return undefined;
  }
  return headerHint(line, cursor);
};
