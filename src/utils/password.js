import bcrypt from 'bcrypt';
import { env } from '../config/env.js';

/**
 * Hashes a plain-text password using bcrypt.
 *
 * @param {string} plainPassword
 * @returns {Promise<string>}
 */
export const hashPassword = async (plainPassword) => {
  return bcrypt.hash(plainPassword, env.bcryptSaltRounds);
};

/**
 * Compares a plain-text password against a bcrypt hash.
 *
 * @param {string} plainPassword
 * @param {string} passwordHash
 * @returns {Promise<boolean>}
 */
export const comparePassword = async (plainPassword, passwordHash) => {
  if (!passwordHash || !passwordHash.startsWith('$2')) {
    return false;
  }
  return bcrypt.compare(plainPassword, passwordHash);
};
