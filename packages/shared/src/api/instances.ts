import { z } from "zod";
import {
  GUEST_MANAGEMENT_TOKEN_PATTERN,
  GUEST_INSTANCE_RAW_LIMIT_BYTES,
  INSTANCE_RAW_LIMIT_BYTES,
  INSTANCE_ID_PATTERN,
} from "../constants";
import { InstanceSchema, InstanceSummarySchema, LogSchema } from "../schemas";
import { InstanceRouteSchema, MAX_INSTANCE_ROUTES } from "../routes";

const RoutesInputSchema = z.array(InstanceRouteSchema).max(MAX_INSTANCE_ROUTES);

export const SaveInstanceSchema = z
  .object({
    raw: z.string().max(INSTANCE_RAW_LIMIT_BYTES),
    webhookIds: z.array(z.string().min(1).max(100)).max(100).optional(),
    routes: RoutesInputSchema.optional(),
  })
  .strict();

export type SaveInstanceInput = z.infer<typeof SaveInstanceSchema>;

export const InstanceDetailResponseSchema = z.object({
  instance: InstanceSchema,
  logs: z.array(LogSchema),
  olderLogsCursor: z.string().optional(),
});

export type InstanceDetailResponse = z.infer<
  typeof InstanceDetailResponseSchema
>;

export const InstancesResponseSchema = z.array(InstanceSummarySchema);

export type InstancesResponse = z.infer<typeof InstancesResponseSchema>;

export const InstanceIdSchema = z.string().regex(INSTANCE_ID_PATTERN);
export const GuestManagementTokenSchema = z
  .string()
  .max(1024)
  .regex(GUEST_MANAGEMENT_TOKEN_PATTERN);

export const GuestInstanceReferenceSchema = z
  .object({
    id: InstanceIdSchema,
    token: GuestManagementTokenSchema,
  })
  .strict();

export type GuestInstanceReference = z.infer<
  typeof GuestInstanceReferenceSchema
>;

export const CreateGuestInstanceSchema = z
  .object({ raw: z.string().max(GUEST_INSTANCE_RAW_LIMIT_BYTES) })
  .strict();

export type CreateGuestInstanceInput = z.infer<
  typeof CreateGuestInstanceSchema
>;

export const GuestInstanceCreateResponseSchema = z.object({
  instance: InstanceSchema,
  token: GuestManagementTokenSchema,
});

export type GuestInstanceCreateResponse = z.infer<
  typeof GuestInstanceCreateResponseSchema
>;

export const MAX_GUEST_INSTANCE_SUMMARIES = 100;

export const GuestInstanceSummariesRequestSchema = z
  .object({
    instances: z
      .array(GuestInstanceReferenceSchema)
      .max(MAX_GUEST_INSTANCE_SUMMARIES),
  })
  .strict();

export type GuestInstanceSummariesRequest = z.infer<
  typeof GuestInstanceSummariesRequestSchema
>;

export const RecentLogsPageResponseSchema = InstanceDetailResponseSchema.pick({
  logs: true,
  olderLogsCursor: true,
});

export type RecentLogsPageResponse = z.infer<
  typeof RecentLogsPageResponseSchema
>;

export const RenameInstanceSchema = z
  .object({
    label: z.string().max(100).optional(),
  })
  .strict();

export type RenameInstanceInput = z.infer<typeof RenameInstanceSchema>;

export const SetInstanceLockedSchema = z
  .object({
    locked: z.boolean(),
  })
  .strict();

export type SetInstanceLockedInput = z.infer<typeof SetInstanceLockedSchema>;

export const SetInstancePublicSchema = z
  .object({
    public: z.boolean(),
  })
  .strict();

export type SetInstancePublicInput = z.infer<typeof SetInstancePublicSchema>;
