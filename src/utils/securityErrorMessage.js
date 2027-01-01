/** Translated text for an error code of the account security Edge Functions. */
const KEYS = {
  invalid_password: 'settings.security.wrongPassword',
  invalid_code: 'auth.invalidCode',
  rate_limited: 'auth.rateLimited',
  mail_unavailable: 'settings.security.emailChangeUnavailable',
};

export const securityErrorMessage = (code, t) => t(KEYS[code] ?? 'settings.security.actionFailed');
