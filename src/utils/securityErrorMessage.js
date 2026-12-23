/** Translated text for an error code of the account security Edge Functions. */
export const securityErrorMessage = (code, t) => (
  code === 'invalid_password' ? t('settings.security.wrongPassword') : t('settings.security.actionFailed')
);
