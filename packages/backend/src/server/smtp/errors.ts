export type SmtpRecipientFailure = { address: string; error: string };

export type SmtpDeliveryResult = {
  accepted: string[];
  rejected: SmtpRecipientFailure[];
  deferred?: SmtpRecipientFailure[];
};

export class SmtpConnectionError extends Error {}

// A 4xx reply: this server did not take the message but another one, or a
// later attempt, may.
export class SmtpTransientError extends Error {
  readonly result: SmtpDeliveryResult | undefined;

  constructor(message: string, result?: SmtpDeliveryResult) {
    super(message);
    this.result = result;
  }
}

// Once the end of data is sent the server may already have queued the
// message, so losing its reply must not lead to sending the message again.
export class SmtpUnknownOutcomeError extends Error {
  readonly rejected: SmtpRecipientFailure[];
  readonly unconfirmed: string[];

  constructor(
    message: string,
    rejected: SmtpRecipientFailure[],
    unconfirmed: string[],
  ) {
    super(message);
    this.rejected = rejected;
    this.unconfirmed = unconfirmed;
  }
}
