import type { HttpResponse } from "./response.js";

/** A response arrived, but not with a status the test expected. */
export class HttpStatusError extends Error {
  /** Always `"HttpStatusError"`. */
  override readonly name = "HttpStatusError";
  constructor(
    message: string,
    /** The response, with its status and body. */
    readonly response: HttpResponse,
    /** The statuses the test expected. */
    readonly expected: readonly number[],
  ) {
    super(message);
  }
}

/** A request was refused before it was sent: a write on a `readOnly` platform. */
export class ReadOnlyError extends Error {
  /** Always `"ReadOnlyError"`. */
  override readonly name = "ReadOnlyError";
}

/** A request, or a redirect it was sent, aims at a host `allowedHosts` does not list. */
export class HostNotAllowedError extends Error {
  /** Always `"HostNotAllowedError"`. */
  override readonly name = "HostNotAllowedError";
}

/** Logging in (or refreshing a token) failed, so the request could not be authenticated. */
export class AuthError extends Error {
  /** Always `"AuthError"`. */
  override readonly name = "AuthError";
}
