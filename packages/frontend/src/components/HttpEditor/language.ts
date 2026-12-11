import { StreamLanguage } from "@codemirror/language";
import { http } from "@codemirror/legacy-modes/mode/http";
import { simpleMode } from "@codemirror/legacy-modes/mode/simple-mode";
import { responseBodyHighlighting } from "./extensions/responseBody/highlighting";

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

export const editorLanguages = {
  dns: StreamLanguage.define(dns),
  smtp: StreamLanguage.define(smtp),
  http: [StreamLanguage.define(http), responseBodyHighlighting],
};

export type EditorSyntax = keyof typeof editorLanguages;
