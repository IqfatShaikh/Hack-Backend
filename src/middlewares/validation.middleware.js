import { ZodError } from 'zod';
import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Formats Zod validation issues into a consistent field-error array.
 *
 * @param {ZodError} zodError
 * @param {string} source
 * @returns {Array<{ location: string, field: string, message: string }>}
 */
const formatZodIssues = (zodError, source) => {
  return zodError.issues.map((issue) => ({
    location: source,
    field: issue.path.length > 0 ? issue.path.join('.') : source,
    message: issue.message,
  }));
};

/**
 * Reusable Zod validation middleware.
 * Accepts either a Zod schema (validates req.body) or an object { body, query, params }.
 *
 * @param {import('zod').ZodTypeAny|{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemaOrMap
 * @returns {Function}
 */
export const validate = (schemaOrMap) => {
  const schemas =
    schemaOrMap && typeof schemaOrMap.safeParse === 'function'
      ? { body: schemaOrMap }
      : schemaOrMap;

  return (req, res, next) => {
    const collectedErrors = [];

    for (const source of ['params', 'query', 'body']) {
      const schema = schemas?.[source];
      if (!schema) {
        continue;
      }

      const result = schema.safeParse(req[source]);
      if (!result.success) {
        collectedErrors.push(...formatZodIssues(result.error, source));
      } else {
        req[source] = result.data;
      }
    }

    if (collectedErrors.length > 0) {
      return next(ApiError.badRequest(API_MESSAGES.VALIDATION_ERROR, collectedErrors));
    }

    return next();
  };
};
