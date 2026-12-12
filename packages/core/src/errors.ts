/**
 * Shared typed error model. Every error crossing an API boundary is an AppError
 * with a stable machine-readable code and an HTTP status.
 */

export const errorCodes = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  MFA_REQUIRED: 'MFA_REQUIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes];

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, httpStatus: number, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function validationError(message: string, details?: unknown): AppError {
  return new AppError(errorCodes.VALIDATION_FAILED, message, 400, details);
}

export function unauthenticatedError(message = 'Authentication required'): AppError {
  return new AppError(errorCodes.UNAUTHENTICATED, message, 401);
}

export function mfaRequiredError(): AppError {
  return new AppError(errorCodes.MFA_REQUIRED, 'Multi-factor authentication code required', 401, { mfa: 'totp' });
}

export function forbiddenError(message = 'Not allowed'): AppError {
  return new AppError(errorCodes.FORBIDDEN, message, 403);
}

export function notFoundError(message = 'Not found'): AppError {
  return new AppError(errorCodes.NOT_FOUND, message, 404);
}

export function conflictError(message: string): AppError {
  return new AppError(errorCodes.CONFLICT, message, 409);
}

export function rateLimitedError(retryAfterSeconds: number): AppError {
  const err = new AppError(errorCodes.RATE_LIMITED, 'Too many requests', 429, { retryAfterSeconds });
  return err;
}
