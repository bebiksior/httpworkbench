import type { Extension } from "@codemirror/state";
import { StreamLanguage } from "@codemirror/language";
import { http } from "@codemirror/legacy-modes/mode/http";
import { simpleMode } from "@codemirror/legacy-modes/mode/simple-mode";
import { responseBodyJsonHelpers } from "./extensions/responseBody/jsonHelpers";
import { responseBodyHighlighting } from "./extensions/responseBody/highlighting";

export type EditorSyntax = "dns" | "http" | "request" | "response" | "smtp";

const dns = simpleMode({
  start: [
    {
      regex: /(QNAME:|ZONE:)(\s+.+)/,
      token: ["propertyName", "string"],
    },
    {
      regex: /(QTYPE:|QCLASS:|TRANSPORT:)(\s+[A-Z0-9_-]+)/,
      token: ["propertyName", "atom"],
    },
    {
      regex: /([A-Z_]+:)(\s+.+)/,
      token: ["propertyName", "variableName"],
    },
  ],
});

const smtp = simpleMode({
  start: [
    {
      regex: /(CLIENT:|EHLO:|SIZE:|ZONE:)(\s+.+)/,
      token: ["propertyName", "string"],
    },
    {
      regex: /(MAIL FROM:|RCPT TO:)(\s+.+)/,
      token: ["propertyName", "atom"],
    },
    {
      regex: /([A-Za-z][\w-]*:)(\s+.+)/,
      token: ["keyword", "variableName"],
    },
  ],
});

const editorLanguageExtensions: Record<EditorSyntax, Extension> = {
  dns: StreamLanguage.define(dns),
  smtp: StreamLanguage.define(smtp),
  http: StreamLanguage.define(http),
  request: [StreamLanguage.define(http), responseBodyHighlighting()],
  response: [
    StreamLanguage.define(http),
    responseBodyHighlighting(),
    responseBodyJsonHelpers(),
  ],
};

export const getEditorLanguageExtension = (
  syntax: EditorSyntax = "http",
): Extension => {
  return editorLanguageExtensions[syntax];
};
