import { addressParser, type Email } from "postal-mime";
import { flattenAddresses } from "./parse";

const originatorHeaders = new Set([
  "from",
  "sender",
  "resent-from",
  "resent-sender",
]);

const countRawOriginatorLines = (raw: string) => {
  const headerEnd = raw.indexOf("\r\n\r\n");
  return (
    raw
      .slice(0, headerEnd === -1 ? raw.length : headerEnd)
      .match(/^(?:resent-)?(?:from|sender)[ \t]*:/gim)?.length ?? 0
  );
};

const isAtHost = (address: string, host: string) => {
  const at = address.lastIndexOf("@");
  return (
    at > 0 &&
    address.indexOf("@") === at &&
    address.slice(at + 1).toLowerCase() === host
  );
};

// Recipients' mail clients may show any From, Sender or Resent-* address, and
// parsers disagree on which of several From headers wins, so every one is checked.
// The raw line count catches headers the parser dropped after a malformed line.
export const sendsOnlyFrom = (email: Email, raw: string, host: string) => {
  const originators = email.headers.filter(({ key }) =>
    originatorHeaders.has(key.trim()),
  );
  const fromHeaders = originators.filter(({ key }) => key.trim() === "from");
  if (
    originators.length !== countRawOriginatorLines(raw) ||
    fromHeaders.length !== 1
  ) {
    return false;
  }
  const parsed = originators.map(({ key, value }) => ({
    key: key.trim(),
    addresses: flattenAddresses(addressParser(value)),
  }));
  const fromAddresses = parsed.find(({ key }) => key === "from")?.addresses;
  if (fromAddresses === undefined || fromAddresses.length === 0) {
    return false;
  }
  return parsed.every(
    ({ addresses }) =>
      addresses.length > 0 &&
      addresses.every(({ address }) => isAtHost(address, host)),
  );
};
