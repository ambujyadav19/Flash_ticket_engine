const { ZodError } = require('zod');
const AppError = require('../utils/AppError');

function notFoundHandler(req, _res, next) {
  next(new AppError(`Route ${req.method} ${req.originalUrl} not found`, 404));
}

function errorHandler(err, _req, res, _next) {
  let error = err;

  if (err instanceof ZodError) {
    const details = err.errors.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    error = new AppError('Validation failed', 400, details);
  } else if (err.name === 'CastError') {
    error = new AppError(`Invalid ${err.path}: ${err.value}`, 400);
  } else if (err.name === 'ValidationError') {
    const details = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
    }));
    error = new AppError('Database validation failed', 400, details);
  } else if (err.code === 11000) {
    const fields = Object.keys(err.keyPattern || {});
    error = new AppError(`Duplicate value for field(s): ${fields.join(', ')}`, 409);
  }

  const statusCode = error.statusCode || 500;
  const payload = {
    status: error.status || 'error',
    message: error.isOperational ? error.message : 'Internal server error',
  };

  if (error.details) {
    payload.details = error.details;
  }

  if (process.env.NODE_ENV === 'development' && !error.isOperational) {
    payload.stack = err.stack;
  }

  if (statusCode >= 500 && process.env.NODE_ENV !== 'test') {
    console.error('[Error]', err);
  }

  res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
