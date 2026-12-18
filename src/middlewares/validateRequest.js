import { API_MESSAGES } from '../constants/messages.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Reusable request validation middleware factory for Phase 1+ modules.
 * Expects a validator function returning { error, value } (compatible with Joi/custom validators).
 *
 * @param {Function} validatorFn
 * @param {'body'|'query'|'params'} [source='body']
 * @returns {Function}
 */
export const validateRequest = (validatorFn, source = 'body') => {
  return (req, res, next) => {
    const result = validatorFn(req[source]);
    if (result?.error) {
      return next(ApiError.badRequest(API_MESSAGES.VALIDATION_ERROR, result.error));
    }
    if (result?.value !== undefined) {
      req[source] = result.value;
    }
    return next();
  };
};
