'use strict';

/** Ошибка, которую можно безопасно показать клиенту. */
class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

/** Ошибка входных данных (HTTP 400). */
class ValidationError extends AppError {
  constructor(message) {
    super(400, message);
    this.name = 'ValidationError';
  }
}

module.exports = { AppError, ValidationError };
