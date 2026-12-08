class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

class ValidationError extends AppError {
  constructor(message = 'Validation failed', details = null) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details = null) {
    super(404, 'NOT_FOUND', message, details);
  }
}

class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details = null, code = 'CONFLICT') {
    super(409, code, message, details);
  }
}

class TimeoutError extends AppError {
  constructor(message = 'Operation timed out', details = null) {
    super(504, 'TIMEOUT_ERROR', message, details);
  }
}

class TaskExecutionError extends AppError {
  constructor(code = 'TASK_EXECUTION_ERROR', message = 'Task execution failed', details = null) {
    super(500, code, message, details);
  }
}

module.exports = {
  AppError,
  ValidationError,
  NotFoundError,
  ConflictError,
  TimeoutError,
  TaskExecutionError,
};
