/** A refusal the client is told: `code` is what the app translates. */
export class LoginError extends Error {
  constructor(status, code, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
