// The one error envelope: { error: { code, message, issues? } }. Core's
// ServiceError codes map to HTTP statuses here and nowhere else; MCP uses the
// same body as a tool error.

import { isExtensionRefusal } from "@baseworks/extensions";
import { ServiceError } from "@quillpath/core";

export type HttpErrorCode =
  | "invalid"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "method_not_allowed"
  | "org_required"
  | "unavailable"
  | "upstream"
  | "internal";

export interface ErrorBody {
  /** `code` is one of HttpErrorCode, or an extension's own refusal code (snake_case). */
  error: { code: string; message: string; issues?: { path: string; message: string }[] };
}

export type ErrorStatus = 400 | 401 | 402 | 403 | 404 | 405 | 409 | 422 | 429 | 500 | 502 | 503;

export const STATUS: Record<HttpErrorCode, ErrorStatus> = {
  invalid: 400,
  org_required: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  internal: 500,
  upstream: 502,
  unavailable: 503,
};

export function errorBody(
  code: HttpErrorCode,
  message: string,
  issues?: { path: string; message: string }[],
): ErrorBody {
  return { error: issues?.length ? { code, message, issues } : { code, message } };
}

/** An error a route raises on purpose, outside core (bad JSON, refused policy). */
export class HttpError extends Error {
  readonly code: HttpErrorCode;
  readonly issues: { path: string; message: string }[];
  constructor(code: HttpErrorCode, message: string, issues: HttpError["issues"] = []) {
    super(message);
    this.name = "HttpError";
    this.code = code;
    this.issues = issues;
  }
}

/** Any thrown value → status and body. Unknown errors become `internal` without details. */
export function toErrorResponse(err: unknown): { status: ErrorStatus; body: ErrorBody } {
  if (err instanceof ServiceError || err instanceof HttpError) {
    const code: HttpErrorCode = err.code;
    return { status: STATUS[code], body: errorBody(code, err.message, err.issues) };
  }
  // An extension refused the operation (a plan limit, say): its status and code.
  if (isExtensionRefusal(err))
    return {
      status: err.status as ErrorStatus,
      body: {
        error: {
          code: err.code,
          message: err.message,
          // A limit refusal's key, count, max, plan and billing link (extensions.ts `detail`).
          ...((err as { details?: Record<string, unknown> }).details ?? {}),
        },
      },
    };
  return { status: 500, body: errorBody("internal", "Internal error") };
}
