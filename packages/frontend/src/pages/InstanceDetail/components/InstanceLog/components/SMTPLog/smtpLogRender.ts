import { sanitizeEmail, type SanitizedEmail } from "@/components/EmailFrame";
import { parseSmtpLogPreview } from "./smtpLogMessage";

export type SmtpLogRender = { email?: SanitizedEmail; text?: string };

const RENDER_CACHE_SIZE = 50;
const renders = new Map<string, Promise<SmtpLogRender>>();

const renderSmtpLog = async (raw: string): Promise<SmtpLogRender> => {
  const { html, text } = await parseSmtpLogPreview(raw);
  return {
    email: html === undefined ? undefined : await sanitizeEmail(html),
    text,
  };
};

export const loadSmtpLogRender = (raw: string) => {
  const cached = renders.get(raw);
  if (cached !== undefined) {
    return cached;
  }
  const render = renderSmtpLog(raw);
  void render.catch(() => renders.delete(raw));
  renders.set(raw, render);
  const oldest = renders.keys().next().value;
  if (renders.size > RENDER_CACHE_SIZE && oldest !== undefined) {
    renders.delete(oldest);
  }
  return render;
};
