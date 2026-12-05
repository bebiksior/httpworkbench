import DOMPurify from "dompurify";
import { hardenLink } from "./hardenLink";
import { elementHasRemoteContent } from "./remoteContent";

export type SanitizedEmail = {
  head: string;
  body: string;
  hasRemoteContent: boolean;
};

export type EmailSanitizer = (html: string) => SanitizedEmail;

const purifier = DOMPurify();
purifier.addHook("afterSanitizeAttributes", hardenLink);

export const sanitizeEmailHtml: EmailSanitizer = (html) => {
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
  return {
    head: document?.querySelector("head")?.innerHTML ?? "",
    body: document?.querySelector("body")?.innerHTML ?? "",
    hasRemoteContent: [...(document?.querySelectorAll("*") ?? [])].some(
      elementHasRemoteContent,
    ),
  };
};
