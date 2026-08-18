/** Error types. Anything that is not an AppError becomes a generic 500. */

export class AppError extends Error {
  constructor(message, { status = 500, code = 'internal_error', details, cause } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    if (cause) this.cause = cause;
    Error.captureStackTrace?.(this, AppError);
  }
}

export const badRequest = (message, details) => new AppError(message, { status: 400, code: 'bad_request', details });
export const unauthorized = (message = 'Missing or invalid API key.') =>
  new AppError(message, { status: 401, code: 'unauthorized' });
export const forbidden = (message = 'Signature verification failed.') =>
  new AppError(message, { status: 403, code: 'forbidden' });
export const notFoundError = (message = 'Record not found.') => new AppError(message, { status: 404, code: 'not_found' });
export const conflict = (message, details) => new AppError(message, { status: 409, code: 'conflict', details });
export const unprocessable = (message, details) =>
  new AppError(message, { status: 422, code: 'validation_failed', details });
