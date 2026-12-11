import { z } from "zod";
import { WebhookMessageSchema, WebhookSchema } from "../schemas";

export const SaveWebhookSchema = z.object({
  name: z.string().min(1).max(100),
  url: z.string().url(),
  message: WebhookMessageSchema,
});

export type SaveWebhookInput = z.infer<typeof SaveWebhookSchema>;

export const TestWebhookSchema = SaveWebhookSchema.pick({
  url: true,
  message: true,
});

export type TestWebhookInput = z.infer<typeof TestWebhookSchema>;

export const WebhooksResponseSchema = z.array(WebhookSchema);

export type WebhooksResponse = z.infer<typeof WebhooksResponseSchema>;
