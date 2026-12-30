/** A problem the user can act on: printed as is, without a stack trace. */
export class UserError extends Error {}

/** No usable answer from the server: offline, timed out, or it is failing. */
export class UnreachableError extends UserError {}

/** The server answered and refused. */
export class RejectedError extends UserError {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
