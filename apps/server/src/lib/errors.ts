export type ErrorCode =
  | 'bad_request'
  | 'validation'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'too_large'
  | 'unavailable'
  | 'mfa_required'
  | 'internal';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, extra?: Record<string, unknown>) => new ApiError(400, 'bad_request', message, extra);
export const unauthorized = (message = 'You need to sign in again.') => new ApiError(401, 'unauthorized', message);
export const forbidden = (message = 'You don’t have permission to do that.') => new ApiError(403, 'forbidden', message);
export const notFound = (what = 'That') => new ApiError(404, 'not_found', `${what} could not be found.`);
export const conflict = (message: string, extra?: Record<string, unknown>) => new ApiError(409, 'conflict', message, extra);
export const rateLimited = (retryAfterMs: number, message = 'You’re doing that too often. Try again in a moment.') =>
  new ApiError(429, 'rate_limited', message, { retryAfter: Math.ceil(retryAfterMs / 1000) });
export const unavailable = (message: string) => new ApiError(503, 'unavailable', message);
