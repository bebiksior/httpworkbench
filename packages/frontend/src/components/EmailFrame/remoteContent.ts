const RESOURCE_ATTRIBUTES = new Set([
  "src",
  "background",
  "poster",
  "lowsrc",
  "dynsrc",
  "data",
]);
const SVG_RESOURCE_ELEMENTS = new Set(["image", "use", "feimage"]);
const INERT_URL = /^(?:data:|cid:|#|about:blank$|$)/i;

type ElementLike = {
  localName: string;
  attributes: Iterable<{ name: string; value: string }>;
  textContent: string | null;
};

const stripLeadingControls = (value: string) => {
  let index = 0;
  while (index < value.length && value.charCodeAt(index) <= 0x20) {
    index += 1;
  }
  return value.slice(index);
};

export const isRemoteUrl = (value: string) =>
  !INERT_URL.test(stripLeadingControls(value.replace(/[\t\n\r]/g, "")));

const skipDescriptors = (value: string, start: number) => {
  let depth = 0;
  let index = start;
  for (; index < value.length; index += 1) {
    const character = value[index];
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth = Math.max(0, depth - 1);
    } else if (character === "," && depth === 0) {
      break;
    }
  }
  return index;
};

export const srcsetUrls = (value: string) => {
  const urls: string[] = [];
  let index = 0;
  while (index < value.length) {
    while (index < value.length && /[\s,]/.test(value[index] ?? "")) {
      index += 1;
    }
    const start = index;
    while (index < value.length && !/\s/.test(value[index] ?? "")) {
      index += 1;
    }
    const url = value.slice(start, index);
    if (url === "") {
      break;
    }
    if (url.endsWith(",")) {
      urls.push(url.replace(/,+$/, ""));
      continue;
    }
    urls.push(url);
    index = skipDescriptors(value, index);
  }
  return urls;
};

const isHexDigit = (code: number) =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x46) ||
  (code >= 0x61 && code <= 0x66);

const isWhitespace = (code: number) =>
  code === 0x20 ||
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0d ||
  code === 0x0c;

const isIdentChar = (code: number) =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  code === 0x2d ||
  code === 0x5f ||
  code >= 0x80;

const readCssEscape = (
  css: string,
  backslashIndex: number,
): { char: string; next: number } => {
  const start = backslashIndex + 1;
  if (start >= css.length) {
    return { char: "\uFFFD", next: css.length };
  }
  const first = css.charCodeAt(start);
  if (first === 0x0a || first === 0x0c) {
    return { char: "", next: start + 1 };
  }
  if (first === 0x0d) {
    return {
      char: "",
      next: css.charCodeAt(start + 1) === 0x0a ? start + 2 : start + 1,
    };
  }
  if (!isHexDigit(first)) {
    return { char: css[start] ?? "", next: start + 1 };
  }
  let end = start;
  while (
    end < css.length &&
    end - start < 6 &&
    isHexDigit(css.charCodeAt(end))
  ) {
    end += 1;
  }
  const codePoint = Number.parseInt(css.slice(start, end), 16);
  let next = end;
  if (next < css.length) {
    const after = css.charCodeAt(next);
    if (after === 0x0d && css.charCodeAt(next + 1) === 0x0a) {
      next += 2;
    } else if (isWhitespace(after)) {
      next += 1;
    }
  }
  const char =
    codePoint > 0 &&
    codePoint <= 0x10ffff &&
    (codePoint < 0xd800 || codePoint > 0xdfff)
      ? String.fromCodePoint(codePoint)
      : "\uFFFD";
  return { char, next };
};

const skipWhitespaceAndComments = (css: string, start: number) => {
  let index = start;
  while (index < css.length) {
    if (isWhitespace(css.charCodeAt(index))) {
      index += 1;
    } else if (css[index] === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2);
      index = end === -1 ? css.length : end + 2;
    } else {
      break;
    }
  }
  return index;
};

const readQuotedString = (
  css: string,
  start: number,
): { value: string; next: number } => {
  const quote = css[start];
  let index = start + 1;
  let value = "";
  while (index < css.length) {
    const ch = css[index];
    if (ch === quote) {
      return { value, next: index + 1 };
    }
    if (ch === "\\") {
      const escaped = readCssEscape(css, index);
      value += escaped.char;
      index = escaped.next;
      continue;
    }
    if (ch === "\n" || ch === "\r" || ch === "\f") {
      return { value, next: index };
    }
    value += ch;
    index += 1;
  }
  return { value, next: css.length };
};

const readIdent = (
  css: string,
  start: number,
): { value: string; next: number } => {
  let index = start;
  let value = "";
  while (index < css.length) {
    const ch = css[index];
    if (ch === "\\") {
      const escaped = readCssEscape(css, index);
      value += escaped.char;
      index = escaped.next;
      continue;
    }
    if (!isIdentChar(css.charCodeAt(index))) {
      break;
    }
    value += ch;
    index += 1;
  }
  return { value, next: index };
};

const readUrlArgument = (
  css: string,
  start: number,
): { url: string; next: number } => {
  let index = skipWhitespaceAndComments(css, start);
  const quote = css[index];
  if (quote === '"' || quote === "'") {
    const parsed = readQuotedString(css, index);
    return { url: parsed.value, next: parsed.next };
  }
  let url = "";
  while (index < css.length) {
    const ch = css[index];
    if (ch === ")" || isWhitespace(css.charCodeAt(index))) {
      break;
    }
    if (ch === "\\") {
      const escaped = readCssEscape(css, index);
      url += escaped.char;
      index = escaped.next;
      continue;
    }
    url += ch;
    index += 1;
  }
  return { url, next: index };
};

export const cssHasRemote = (css: string) => {
  const stack: ("image-set" | "other")[] = [];
  let index = 0;

  while (index < css.length) {
    const ch = css[index];

    if (ch === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2);
      index = end === -1 ? css.length : end + 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const parsed = readQuotedString(css, index);
      if (stack.at(-1) === "image-set" && isRemoteUrl(parsed.value)) {
        return true;
      }
      index = parsed.next;
      continue;
    }

    if (ch === "@") {
      const ident = readIdent(css, index + 1);
      index = ident.next;
      if (ident.value.toLowerCase() === "import") {
        const argStart = skipWhitespaceAndComments(css, index);
        if (css[argStart] === '"' || css[argStart] === "'") {
          const parsed = readQuotedString(css, argStart);
          if (isRemoteUrl(parsed.value)) {
            return true;
          }
          index = parsed.next;
        }
      }
      continue;
    }

    if (ch === "(") {
      stack.push("other");
      index += 1;
      continue;
    }

    if (ch === ")") {
      stack.pop();
      index += 1;
      continue;
    }

    if (ch === "\\" || isIdentChar(css.charCodeAt(index))) {
      const ident = readIdent(css, index);
      index = ident.next;
      if (css[index] === "(") {
        const fnName = ident.value.toLowerCase();
        index += 1;
        if (fnName === "url" || fnName === "src") {
          const parsed = readUrlArgument(css, index);
          if (isRemoteUrl(parsed.url)) {
            return true;
          }
          index = parsed.next;
          stack.push("other");
        } else if (fnName === "image-set" || fnName === "-webkit-image-set") {
          stack.push("image-set");
        } else {
          stack.push("other");
        }
      }
      continue;
    }

    index += 1;
  }

  return false;
};

const attributeHasRemote = (localName: string, name: string, value: string) => {
  const attribute = name.toLowerCase();
  if (attribute === "style") {
    return cssHasRemote(value);
  }
  if (attribute === "srcset") {
    return srcsetUrls(value).some(isRemoteUrl);
  }
  if (attribute === "href" || attribute === "xlink:href") {
    return SVG_RESOURCE_ELEMENTS.has(localName) && isRemoteUrl(value);
  }
  return RESOURCE_ATTRIBUTES.has(attribute) && isRemoteUrl(value);
};

export const elementHasRemoteContent = (element: ElementLike) => {
  const localName = element.localName.toLowerCase();
  if (localName === "style" && cssHasRemote(element.textContent ?? "")) {
    return true;
  }
  for (const { name, value } of element.attributes) {
    if (attributeHasRemote(localName, name, value)) {
      return true;
    }
  }
  return false;
};
