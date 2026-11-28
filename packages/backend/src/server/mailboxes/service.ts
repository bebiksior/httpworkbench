import {
  mailboxAddress,
  type Mailbox,
  type MailboxSummary,
  type UpdateMailboxInput,
} from "shared";
import { instancePolicies, smtpConfig } from "../../config";
import {
  addMailbox,
  countActiveMailboxesByOwner,
  deleteMailbox,
  getMailboxById,
  getMailboxSummariesByOwner,
  hasActiveInstance,
  mailboxIdExists,
  updateMailbox,
  type MailboxRecord,
} from "../../storage";
import { generateInstanceID } from "../utils";
import { fail, type MailboxServiceResult } from "./result";

const instancesDomain = smtpConfig.instancesDomain;
const maxMailboxesPerOwner = 100;
const defaultLocalPart = "inbox";
const defaultMailboxTtlMs = 14 * 24 * 60 * 60 * 1000;

const withAddress = <T extends MailboxRecord>(mailbox: T) => ({
  ...mailbox,
  address: mailboxAddress(mailbox, instancesDomain),
});

const found = (
  mailbox: MailboxRecord | undefined,
): MailboxServiceResult<Mailbox> =>
  mailbox === undefined
    ? fail("Mailbox not found", 404)
    : { ok: true, value: withAddress(mailbox) };

export const listOwnedMailboxes = (ownerId: string): MailboxSummary[] =>
  getMailboxSummariesByOwner(ownerId).map(withAddress);

export const getOwnedMailbox = (
  mailboxId: string,
  ownerId: string,
): MailboxServiceResult<Mailbox> => {
  const mailbox = getMailboxById(mailboxId);
  return found(mailbox?.ownerId === ownerId ? mailbox : undefined);
};

const canReadMailbox = (
  mailbox: Pick<Mailbox, "ownerId" | "public">,
  userId: string | undefined,
) => mailbox.public || mailbox.ownerId === userId;

export const getReadableMailbox = (
  mailboxId: string,
  userId: string | undefined,
): MailboxServiceResult<Mailbox> => {
  const mailbox = getMailboxById(mailboxId);
  return found(
    mailbox !== undefined && canReadMailbox(mailbox, userId)
      ? mailbox
      : undefined,
  );
};

const generateMailboxId = () => {
  for (;;) {
    const id = generateInstanceID();
    if (!mailboxIdExists(id) && !hasActiveInstance(id)) {
      return id;
    }
  }
};

const expiresAfter = (ttlMs: number, now: number) =>
  now + Math.min(ttlMs, instancePolicies.maxTtlMs);

export const createMailbox = (input: {
  ownerId: string;
  localPart?: string;
  label?: string;
  ttlMs?: number;
}): MailboxServiceResult<Mailbox> => {
  if (countActiveMailboxesByOwner(input.ownerId) >= maxMailboxesPerOwner) {
    return fail(
      `Mailbox limit reached (${maxMailboxesPerOwner} active). Delete unused mailboxes first.`,
      403,
    );
  }
  const now = Date.now();
  return found(
    addMailbox({
      id: generateMailboxId(),
      ownerId: input.ownerId,
      localPart: input.localPart ?? defaultLocalPart,
      label: input.label === "" ? undefined : input.label,
      createdAt: now,
      expiresAt: expiresAfter(input.ttlMs ?? defaultMailboxTtlMs, now),
    }),
  );
};

export const updateOwnedMailbox = (
  mailboxId: string,
  ownerId: string,
  patch: UpdateMailboxInput,
): MailboxServiceResult<Mailbox> => {
  const owned = getOwnedMailbox(mailboxId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  return found(
    updateMailbox(mailboxId, {
      ...(patch.localPart === undefined ? {} : { localPart: patch.localPart }),
      ...(patch.label === undefined
        ? {}
        : { label: patch.label === "" ? undefined : patch.label }),
    }),
  );
};

const extendedExpiration = (expiresAt: number | undefined, ttlMs: number) =>
  expiresAt === undefined
    ? undefined
    : Math.max(expiresAt, expiresAfter(ttlMs, Date.now()));

export const extendOwnedMailbox = (
  mailboxId: string,
  ownerId: string,
  options: { ttlMs?: number; forever?: boolean } = {},
): MailboxServiceResult<Mailbox> => {
  if (options.forever === true && instancePolicies.isHosted) {
    return fail("Mailboxes cannot live forever on this server", 403);
  }
  const owned = getOwnedMailbox(mailboxId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  const { expiresAt } = owned.value;
  if (expiresAt === undefined) {
    return owned;
  }
  return found(
    updateMailbox(mailboxId, {
      expiresAt:
        options.forever === true
          ? undefined
          : extendedExpiration(
              expiresAt,
              options.ttlMs ?? instancePolicies.maxTtlMs,
            ),
    }),
  );
};

export const setOwnedMailboxLocked = (
  mailboxId: string,
  ownerId: string,
  locked: boolean,
): MailboxServiceResult<Mailbox> => {
  const owned = getOwnedMailbox(mailboxId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  return found(
    updateMailbox(mailboxId, {
      locked,
      ...(locked
        ? {
            expiresAt: extendedExpiration(
              owned.value.expiresAt,
              instancePolicies.maxTtlMs,
            ),
          }
        : {}),
    }),
  );
};

export const setOwnedMailboxPublic = (
  mailboxId: string,
  ownerId: string,
  isPublic: boolean,
): MailboxServiceResult<Mailbox> => {
  const owned = getOwnedMailbox(mailboxId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  return found(updateMailbox(mailboxId, { public: isPublic }));
};

export const deleteOwnedMailbox = (
  mailboxId: string,
  ownerId: string,
): MailboxServiceResult<Mailbox> => {
  const owned = getOwnedMailbox(mailboxId, ownerId);
  if (!owned.ok) {
    return owned;
  }
  if (owned.value.locked) {
    return fail("Mailbox is locked. Unlock it before deleting.", 409);
  }
  deleteMailbox(mailboxId);
  return owned;
};
