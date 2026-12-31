/** An answer the API gives on purpose. */
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Messages our own SQL functions raise; the UI shows them. P0001 is a plain
// `raise exception`, which only our functions and triggers use.
export const OWN_MESSAGES = {
  42501: ['Not authorized'],
  22023: ['Invalid push endpoint', 'Invalid push keys', 'Invalid language'],
};

const CONNECTION_ERRORS = /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|EAI_AGAIN|EPIPE)$/;

const statusOf = ({ code = '', message = '' }) => {
  if (code === 'P0001') return 400;
  if (code === '42501') return 403;
  if (code === '23505' || code === '23503') return 409;
  if (/^2[23]/.test(code)) return 400;
  if (code === '57014' || /timeout exceeded when trying to connect|Query read timeout/.test(message)) return 504;
  if (/^(08|53|57P|28)/.test(code) || CONNECTION_ERRORS.test(code) || /Connection terminated/.test(message)) return 503;
  return 500;
};

const GENERIC = { 400: 'Invalid request', 403: 'Not allowed', 409: 'Conflict', 500: 'Internal error', 503: 'Database not available', 504: 'Timeout' };

/** The answer to an error of the database: only our own messages pass. */
export const describeError = (error) => {
  const code = error.code ?? '';
  const own = code === 'P0001' || !!OWN_MESSAGES[code]?.includes(error.message);
  const status = statusOf(error);
  return { status, own, body: { code, message: own ? error.message : GENERIC[status] } };
};
