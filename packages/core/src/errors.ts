// The service layer's error. REST maps `code` to a status, MCP to a tool error,
// the web adapter to its own error type. The message is for logs, not for users.

export type ServiceErrorCode =
  | "not_found"
  | "invalid"
  | "conflict"
  | "forbidden"
  /** A port the call needs is not configured here (e.g. no key issuer). */
  | "unavailable";

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  /** Field-level problems from input validation. */
  readonly issues: { path: string; message: string }[];

  constructor(code: ServiceErrorCode, message: string, issues: ServiceError["issues"] = []) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.issues = issues;
  }
}

export const notFound = (what: string) => new ServiceError("not_found", `${what} not found`);
export const invalid = (message: string) => new ServiceError("invalid", message);
export const conflict = (message: string) => new ServiceError("conflict", message);
