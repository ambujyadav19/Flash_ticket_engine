const AppError = require('../utils/AppError');

/**
 * Validates req.body, req.query, and/or req.params against Zod schemas.
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 */
function validate(schemas) {
  return (req, _res, next) => {
    const issues = [];

    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part]);
      if (!result.success) {
        for (const err of result.error.errors) {
          issues.push({
            location: part,
            path: err.path.join('.'),
            message: err.message,
          });
        }
      } else {
        req[part] = result.data;
      }
    }

    if (issues.length > 0) {
      return next(new AppError('Validation failed', 400, issues));
    }

    return next();
  };
}

module.exports = validate;
