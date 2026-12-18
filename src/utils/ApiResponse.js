import { HTTP_STATUS } from '../constants/httpStatus.js';

/**
 * Standardized API response wrapper ensuring a uniform JSON contract.
 */
export class ApiResponse {
  /**
   * @param {object} params
   * @param {boolean} [params.success=true]
   * @param {string} params.message
   * @param {*} [params.data]
   * @param {object} [params.meta]
   * @param {Array|object} [params.errors]
   */
  constructor({ success = true, message, data, meta, errors }) {
    this.success = success;
    this.message = message;
    if (data !== undefined) {
      this.data = data;
    }
    if (meta !== undefined) {
      this.meta = meta;
    }
    if (errors !== undefined && errors !== null) {
      this.errors = errors;
    }
  }
}

/**
 * Sends a standardized success response.
 *
 * @param {import('express').Response} res
 * @param {object} options
 * @param {number} [options.statusCode=200]
 * @param {string} options.message
 * @param {*} [options.data]
 * @param {object} [options.meta]
 * @returns {import('express').Response}
 */
export const sendSuccess = (
  res,
  { statusCode = HTTP_STATUS.OK, message, data, meta }
) => {
  return res.status(statusCode).json(
    new ApiResponse({
      success: true,
      message,
      data,
      meta,
    })
  );
};

/**
 * Sends a standardized error response.
 *
 * @param {import('express').Response} res
 * @param {object} options
 * @param {number} [options.statusCode=500]
 * @param {string} options.message
 * @param {Array|object|null} [options.errors]
 * @returns {import('express').Response}
 */
export const sendError = (
  res,
  { statusCode = HTTP_STATUS.INTERNAL_SERVER_ERROR, message, errors }
) => {
  return res.status(statusCode).json(
    new ApiResponse({
      success: false,
      message,
      errors,
    })
  );
};
