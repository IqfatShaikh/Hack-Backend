/**
 * Numeric precision helpers for MongoDB Float (IEEE 754 double) fields that
 * replaced MySQL DECIMAL(p, s) columns during the Phase 2 Prisma migration.
 */

/**
 * Rounds a finite numeric value to `decimals` places and returns a JS number.
 * Throws if the input is non-finite when `allowNull` is false.
 *
 * @param {number|string|null|undefined} value
 * @param {number} decimals
 * @param {boolean} [allowNull=true]
 * @returns {number|null}
 */
export const roundNumeric = (value, decimals, allowNull = true) => {
  if (value === null || value === undefined || value === '') {
    if (allowNull) {
      return null;
    }
    throw new Error('Expected a finite numeric value');
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value: ${value}`);
  }
  const factor = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * factor) / factor;
};

/** Matches MySQL DECIMAL(10, 7) precision for GPS coordinates. */
export const toCoordinateFloat = (value, allowNull = false) => roundNumeric(value, 7, allowNull);

/** Matches MySQL DECIMAL(12, 4) precision for sensor readings and alert thresholds. */
export const toReadingFloat = (value, allowNull = false) => roundNumeric(value, 4, allowNull);

/** Matches MySQL DECIMAL(10, 2) / DECIMAL(12, 2) precision for capacities and quantities. */
export const toQuantityFloat = (value, allowNull = false) => roundNumeric(value, 2, allowNull);
