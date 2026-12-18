/**
 * Wraps async route controllers so rejected promises are forwarded to Express error middleware.
 *
 * @param {Function} fn - Async Express handler (req, res, next)
 * @returns {Function}
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
