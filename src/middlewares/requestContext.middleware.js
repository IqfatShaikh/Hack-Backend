import crypto from 'node:crypto';

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{8,64}$/;

/**
 * Attaches a sanitized correlation ID to every request and response (X-Request-Id).
 */
export const requestContextMiddleware = (req, res, next) => {
  const incomingId =
    typeof req.headers['x-request-id'] === 'string'
      ? req.headers['x-request-id'].trim()
      : '';

  const requestId = SAFE_REQUEST_ID_REGEX.test(incomingId)
    ? incomingId
    : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  return next();
};
