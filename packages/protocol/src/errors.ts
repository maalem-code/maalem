/**
 * Why a request failed, in a form a page can act on without reading the message: `forbidden` (the account may not),
 * `not_found` (the thing is gone or never existed), `conflict` (it already exists or changed meanwhile), `limit` (a cap was hit),
 * `invalid` (the request itself is wrong). The message stays for people; an error without a code is unexpected.
 */
export const ERROR_CODES = ["forbidden", "not_found", "conflict", "limit", "invalid"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class MaalemError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "MaalemError";
  }
}

export const forbidden = (message: string) => new MaalemError("forbidden", message);
export const notFound = (message: string) => new MaalemError("not_found", message);
export const conflict = (message: string) => new MaalemError("conflict", message);
export const limit = (message: string) => new MaalemError("limit", message);
export const invalid = (message: string) => new MaalemError("invalid", message);

/** The code of an error thrown by a handler, if it has one. */
export const errorCode = (e: unknown): ErrorCode | undefined => (e instanceof MaalemError ? e.code : undefined);
