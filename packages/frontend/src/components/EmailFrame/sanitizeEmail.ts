import DOMPurify from "dompurify";
import { hasRemoteContent } from "./emailDocument";
import { hardenLink } from "./hardenLink";

export type SanitizedEmail = {
  head: string;
  body: string;
  hasRemoteContent: boolean;
};

const purifier = DOMPurify();
purifier.addHook("afterSanitizeAttributes", hardenLink);

export const sanitizeEmailHtml = (html: string): SanitizedEmail => {
  const root = purifier.sanitize(html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    FORBID_TAGS: [
      "base",
      "button",
      "form",
      "input",
      "link",
      "meta",
      "select",
      "textarea",
    ],
    FORBID_ATTR: ["action", "formaction", "ping"],
  });
  const document = root instanceof Element ? root : undefined;
  const head = document?.querySelector("head")?.innerHTML ?? "";
  const body = document?.querySelector("body")?.innerHTML ?? "";
  return {
    head,
    body,
    hasRemoteContent: hasRemoteContent(head) || hasRemoteContent(body),
  };
};
