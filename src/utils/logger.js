const SENSITIVE_KEY_REGEX =
  /pass(word)?|secret|token|authorization|apikey|api_key|database_url|databaseurl|cookie|signature/i;

/**
 * Recursively clones and redacts sensitive metadata keys before writing logs.
 *
 * @param {unknown} value
 * @param {number} [depth=0]
 * @returns {unknown}
 */
export const sanitizeLogMeta = (value, depth = 0) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (depth > 4) {
    return '[Truncated]';
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(process.env.NODE_ENV !== 'production' && value.stack ? { stack: value.stack } : {}),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeLogMeta(item, depth + 1));
  }

  if (typeof value === 'object') {
    const sanitized = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = sanitizeLogMeta(entry, depth + 1);
      }
    }
    return sanitized;
  }

  if (typeof value === 'string' && value.length > 500) {
    return `${value.slice(0, 500)}...`;
  }

  return value;
};

/**
 * Structured logger utility with automatic sensitive-field redaction.
 */
const formatMessage = (level, message, meta) => {
  const timestamp = new Date().toISOString();
  const base = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
  if (meta !== undefined) {
    const safeMeta = sanitizeLogMeta(meta);
    return `${base} ${typeof safeMeta === 'string' ? safeMeta : JSON.stringify(safeMeta)}`;
  }
  return base;
};

export const logger = {
  info(message, meta) {
    console.log(formatMessage('info', message, meta));
  },
  warn(message, meta) {
    console.warn(formatMessage('warn', message, meta));
  },
  error(message, meta) {
    console.error(formatMessage('error', message, meta));
  },
  debug(message, meta) {
    if (process.env.NODE_ENV !== 'production') {
      console.debug(formatMessage('debug', message, meta));
    }
  },
};
