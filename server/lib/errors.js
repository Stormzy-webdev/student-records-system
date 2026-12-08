// Errors that carry an HTTP status, so routes can just `throw`.
export class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export class NotFoundError extends AppError {
  constructor(message) {
    super(404, message);
  }
}

export class BadRequestError extends AppError {
  constructor(message) {
    super(400, message);
  }
}

/** One or more business rules failed. `errors` is [{ rule, message }]. */
export class RuleViolationError extends AppError {
  constructor(errors, message = 'The request breaks one or more business rules.') {
    super(422, message, { errors });
    this.errors = errors;
  }
}
