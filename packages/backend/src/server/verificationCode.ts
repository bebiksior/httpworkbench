type Span = { start: number; end: number };

type Candidate = Span & { value: string };

type Scored = Candidate & { distance: number };

// Han, Kana and Hangul are left out so a code can follow 验证码是 without a space.
const letter = String.raw`\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}`;

const referenceWords =
  "order|invoice|ticket|case|ref|reference|tracking|receipt|booking|reservation|confirmation|itinerary|flight|account|acct|customer|member|policy|claim|transaction|room|gate|seat|table|unit|apt|suite|box|zip";

const notBeforeCode = [
  String.raw`[${letter}\p{N}_#$€£¥+@/=.,-]`,
  String.raw`[\d$€£¥]\s`,
  String.raw`\b(?:${referenceWords})(?:\s?(?:number|no|num|id|#))?[\s:.#-]{0,3}`,
  String.raw`\b(?:to|at|call|dial|text|txt|ext|ending(?:\sin)?|ends\s(?:in|with))\s`,
  String.raw`\b(?:USD|EUR|GBP|INR|PLN|Rs)\.?\s?`,
].join("|");

const notAfterCode = [
  String.raw`[${letter}\p{N}_@/%-]`,
  String.raw`[.,: -]\d`,
  String.raw`\s?(?:[$€£¥]|(?:USD|EUR|GBP|INR|PLN|zł)(?![${letter}]))`,
].join("|");

const digitCode = new RegExp(
  String.raw`(?<!${notBeforeCode})(?<prefix>[A-Z]{1,2}-)?(?<digits>\d{3}[ -]\d{3}|\d{4,8})(?!${notAfterCode})`,
  "giu",
);

const alphanumericCode = new RegExp(
  String.raw`(?<![${letter}\p{N}_#@/=.-])(?=[A-Z\d]*\d)(?=[A-Z\d]*[A-Z])[A-Z\d]{4,8}(?![${letter}\p{N}_@/-])`,
  "gu",
);

// Words that name the code itself anchor a number on either side.
const codeWords =
  /(?<!(?:promo|coupon|discount|voucher|gift|referral|zip|postal|post|area|country|bar|qr)[\s-]?)(?:code|c[oó]dig|codice|\botp\b|\bpin\b|pass ?code|(?:one[- ]?time|temporary)\s+password|\b[mp]?tan\b|kod|код|验证码|驗證碼|認証|コード|인증)/giu;

// Words that name an action anchor a number before them ("Use 7781 to log in")
// but not one further after them, which is how sign-in alerts list places.
const actionWords =
  /v[eé]rif|\blog(?:ging)?[- ]?in|\bsign(?:ing)?[- ]?(?:in|up)|\bone[- ]?time|\b2fa\b|authenticat/giu;

// Links, email addresses and dates: any word holding a slash or an @.
const linksAndAddresses = /(?<!\S)\S*[/@]\S*/gu;

const sentenceEnd = /[.!?。！？]+(?=\s|$)/gu;

const senderLabel =
  /^(?:<#>\s*)?(?:\[[^\]]{1,24}\]|[\p{L}\p{N}&.' ]{1,24}[:-])?$/u;

const notForAlphanumeric =
  /%|\b(?:off|promo|coupon|discount|voucher|sale|order|flight|booking|reservation|itinerary|confirmation)\b/i;

const looksLikeYear = /^(?:19|20)\d\d$/;

// Mail subjects can be any length, and codes come first in real messages.
const maxTextLength = 2_000;
const maxGap = 40;
const attachedGap = 6;

const spans = (text: string, pattern: RegExp): Span[] =>
  [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));

const gap = (a: Span, b: Span) => Math.max(a.start - b.end, b.start - a.end, 0);

const digitCandidates = (text: string): Candidate[] =>
  [...text.matchAll(digitCode)].flatMap((match) => {
    const { prefix, digits } = match.groups ?? {};
    if (digits === undefined) return [];
    // The pattern is case-insensitive for the words around a code, but a
    // prefix such as G- is upper case.
    if (prefix !== undefined && !/^[A-Z]{1,2}-$/.test(prefix)) return [];
    return [
      {
        value: digits.replace(/\D/g, ""),
        start: match.index,
        end: match.index + match[0].length,
      },
    ];
  });

const isBare = (text: string, code: Candidate) =>
  senderLabel.test(
    `${text.slice(0, code.start)}${text.slice(code.end)}`
      .replace(/[\s.!]+$/, "")
      .trim(),
  );

// Any other plausible candidate in the nearest one's sentence makes it a guess,
// even one too far from the wording to be picked itself.
const pick = (
  anchored: Scored[],
  plausible: Scored[],
  sentenceOf: (span: Span) => number,
  hint: string | undefined,
) => {
  const [nearest] = anchored.toSorted((a, b) => a.distance - b.distance);
  if (nearest === undefined) return undefined;
  const rivals = plausible.filter(
    (candidate) =>
      candidate.value !== nearest.value &&
      (candidate.distance === nearest.distance ||
        sentenceOf(candidate) === sentenceOf(nearest)),
  );
  if (rivals.length === 0) return nearest.value;
  return hint !== undefined &&
    [nearest, ...rivals].some((candidate) => candidate.value === hint)
    ? hint
    : undefined;
};

export const extractVerificationCode = (
  text: string,
  hint?: string,
): string | undefined => {
  const masked = text
    .slice(0, maxTextLength)
    .replace(linksAndAddresses, (match) => " ".repeat(match.length));
  const digits = digitCandidates(masked);
  const [only] = digits;
  if (digits.length === 1 && only !== undefined && isBare(masked, only)) {
    return only.value;
  }

  const codeSpans = spans(masked, codeWords);
  const actionSpans = spans(masked, actionWords);
  const distance = (candidate: Span) =>
    Math.min(
      ...codeSpans.map((word) => gap(candidate, word)),
      ...actionSpans.map((word) =>
        candidate.end <= word.start || gap(candidate, word) <= attachedGap
          ? gap(candidate, word)
          : Infinity,
      ),
    );
  const ends = spans(masked, sentenceEnd);
  const sentenceOf = (span: Span) =>
    ends.filter((end) => end.start < span.start).length;

  const plausibleDigits = digits
    .map((candidate) => ({ ...candidate, distance: distance(candidate) }))
    .filter(
      ({ value, distance }) =>
        !looksLikeYear.test(value) || distance <= attachedGap,
    );
  const anchoredDigits = plausibleDigits.filter(
    (candidate) => candidate.distance <= maxGap,
  );
  if (anchoredDigits.length > 0) {
    return pick(anchoredDigits, plausibleDigits, sentenceOf, hint);
  }

  if (notForAlphanumeric.test(masked)) return undefined;
  const alphanumeric = spans(masked, alphanumericCode).map((span) => ({
    ...span,
    value: masked.slice(span.start, span.end),
    distance: Math.min(...codeSpans.map((word) => gap(span, word))),
  }));
  return pick(
    alphanumeric.filter((candidate) => candidate.distance <= attachedGap),
    alphanumeric,
    sentenceOf,
    hint,
  );
};
