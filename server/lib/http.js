import { BadRequestError } from './errors.js';

/** Parses a positive integer id from a route/body value or throws 400. */
export function parseId(value, name = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) {
    throw new BadRequestError(`${name} must be a positive integer.`);
  }
  return n;
}

const TERM_CODE = /^\d{4}S[12]$/;

export function parseTermCode(value, { required = true } = {}) {
  if (value === undefined || value === '') {
    if (required) throw new BadRequestError('term is required (e.g. 2026S2).');
    return undefined;
  }
  if (!TERM_CODE.test(String(value))) throw new BadRequestError(`"${value}" is not a valid term code (e.g. 2026S2).`);
  return String(value);
}

const OPERATOR = /^[A-Za-z0-9._@-]{1,60}$/;

/**
 * Who is making the change, for the audit trail. A real deployment would
 * take this from the authenticated session; this demo accepts an X-Operator
 * header and defaults to a fixed registrar account.
 */
export function operatorOf(req) {
  const header = req.get('X-Operator');
  return header && OPERATOR.test(header) ? header : 'registrar.web';
}
