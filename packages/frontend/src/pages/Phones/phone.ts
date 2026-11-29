import dayjs from "dayjs";
import type { PhoneWake, Sms } from "shared";

export const formatPhoneNumber = (number: string) => {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(number);
  return match === null ? number : `+1 (${match[1]}) ${match[2]}-${match[3]}`;
};

export const formatWakeWindow = (
  { scheduled, usageWindowStart: start, usageWindowEnd: end }: PhoneWake,
  now = Date.now(),
) => {
  if (!scheduled || end === undefined || end <= now) return undefined;
  return start === undefined || start <= now
    ? `Awake until ${dayjs(end).format("HH:mm")}`
    : `Awake ${dayjs(start).format("HH:mm")}–${dayjs(end).format("HH:mm")}`;
};

const CODE_CONTEXT =
  /code|c[oó]digo|\botp\b|\bpin\b|pass(code|word)|one[- ]?time|verif|2fa|log ?in|sign ?in|share|expir|valid|kod|код|验证码|認証/i;

// What may surround a code sent on its own, such as "Foo:", "[Foo]" or "G-".
const SENDER_LABEL = /^(?:\[[^\]]{1,24}\]|[\p{L}\p{N}&.' ]{1,24}[:-])?$/u;

// Providers report a parsedCode for any number, such as a year in a booking
// confirmation, so only offer it when the text reads like a verification SMS.
export const smsCode = ({ text, parsedCode }: Sms) => {
  if (parsedCode === undefined || parsedCode === "") return undefined;
  const rest = text
    .replace(parsedCode, "")
    .replace(/[\s.!]+$/, "")
    .trim();
  return CODE_CONTEXT.test(text) || SENDER_LABEL.test(rest)
    ? parsedCode
    : undefined;
};
