const MIME_TYPES: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  json: "application/json",
  xml: "application/xml",
  txt: "text/plain",
  css: "text/css",
  js: "application/javascript",
  svg: "image/svg+xml",
};

export const normalizeLineEndings = (value: string) =>
  value.replace(/\r\n/g, "\n");

export const detectContentTypeFromFileName = (fileName: string): string => {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";

  if (extension !== "" && MIME_TYPES[extension] !== undefined) {
    return MIME_TYPES[extension];
  }

  return "text/plain";
};

const HTTP_HEADER_SEPARATOR = /\r?\n\r?\n/;
const HTTP_LINE_BREAK = /\r?\n/;
const HTML_BODY_PREFIX = /^<(!doctype html\b|html\b|[a-z][\w:-]*\b)/i;

type ResponseBodySyntax = "html" | "json";

type HttpResponseSections = {
  headerBlock: string;
  body: string;
  bodyStart: number;
};

export const formatStaticHttpResponse = (params: {
  body: string;
  contentType: string;
}): string => {
  const { body, contentType } = params;

  return [
    "HTTP/1.1 200 OK",
    `Content-Type: ${contentType}`,
    "Access-Control-Allow-Origin: *",
    "Access-Control-Allow-Headers: *",
    "",
    body,
  ].join("\r\n");
};

export const DEFAULT_HTTP_RESPONSE = formatStaticHttpResponse({
  body: "<h1>Hello World</h1>",
  contentType: "text/html",
});

export const splitHttpResponse = (
  raw: string | undefined,
): HttpResponseSections | undefined => {
  if (raw === undefined || raw === "") {
    return undefined;
  }

  const match = HTTP_HEADER_SEPARATOR.exec(raw);
  if (match?.index === undefined) {
    return undefined;
  }

  return {
    headerBlock: raw.slice(0, match.index),
    body: raw.slice(match.index + match[0].length),
    bodyStart: match.index + match[0].length,
  };
};

const getContentType = (headerBlock: string) => {
  for (const line of headerBlock.split(HTTP_LINE_BREAK)) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex === -1) {
      continue;
    }

    const currentHeaderName = line
      .slice(0, separatorIndex)
      .trim()
      .toLowerCase();
    if (currentHeaderName !== "content-type") {
      continue;
    }

    return line.slice(separatorIndex + 1).trim();
  }

  return undefined;
};

const getResponseBodySyntaxFromContentType = (
  contentType: string | undefined,
): ResponseBodySyntax | undefined => {
  if (contentType === undefined || contentType === "") {
    return undefined;
  }

  const mimeType = contentType.split(";")[0]?.trim().toLowerCase();
  if (mimeType === undefined || mimeType === "") {
    return undefined;
  }

  if (mimeType === "text/html" || mimeType === "application/xhtml+xml") {
    return "html";
  }

  if (mimeType === "application/json" || mimeType.endsWith("+json")) {
    return "json";
  }

  return undefined;
};

const sniffResponseBodySyntax = (
  body: string,
): ResponseBodySyntax | undefined => {
  const trimmed = body.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      return undefined;
    }
  }

  if (HTML_BODY_PREFIX.test(trimmed)) {
    return "html";
  }

  return undefined;
};

export const getResponseBodySyntaxSource = (raw: string) => {
  const sections = splitHttpResponse(raw);
  const body = sections?.body ?? raw;
  if (body === "") {
    return undefined;
  }
  const contentType =
    sections === undefined ? undefined : getContentType(sections.headerBlock);
  const syntax =
    getResponseBodySyntaxFromContentType(contentType) ??
    sniffResponseBodySyntax(body);
  if (syntax === undefined) {
    return undefined;
  }
  return { syntax, body, bodyStart: sections?.bodyStart ?? 0 };
};

export const extractHttpBody = (raw: string | undefined) =>
  splitHttpResponse(raw)?.body ?? raw ?? "";
