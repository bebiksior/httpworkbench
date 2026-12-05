import { sanitizeEmail, type SanitizedEmail } from "@/components/EmailFrame";
import { parseSmtpLogPreview, type SmtpLogPreview } from "./smtpLogMessage";

export type SmtpLogRender = Omit<SmtpLogPreview, "html"> & {
  email?: SanitizedEmail;
};

type CachedRender = {
  digest: string;
  promise: Promise<SmtpLogRender>;
};

const RENDER_CACHE_SIZE = 50;
const renders = new Map<string, CachedRender>();

const rawDigest = (raw: string) => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return `${raw.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
};

const renderSmtpLog = async (raw: string): Promise<SmtpLogRender> => {
  const { html, ...preview } = await parseSmtpLogPreview(raw);
  return {
    ...preview,
    email: html === undefined ? undefined : await sanitizeEmail(html),
  };
};

export const loadSmtpLogRender = (cacheKey: string, raw: string) => {
  const digest = rawDigest(raw);
  const cached = renders.get(cacheKey);
  if (cached?.digest === digest) {
    renders.delete(cacheKey);
    renders.set(cacheKey, cached);
    return cached.promise;
  }
  const promise = renderSmtpLog(raw);
  const entry: CachedRender = { digest, promise };
  void promise.catch(() => {
    if (renders.get(cacheKey) === entry) {
      renders.delete(cacheKey);
    }
  });
  renders.delete(cacheKey);
  renders.set(cacheKey, entry);
  const oldest = renders.keys().next().value;
  if (renders.size > RENDER_CACHE_SIZE && oldest !== undefined) {
    renders.delete(oldest);
  }
  return promise;
};
