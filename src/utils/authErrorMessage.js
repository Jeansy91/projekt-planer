// Translated text for an error of the login (/api/auth)
const KEYS = {
  invalid_credentials: 'auth.invalidCredentials',
  invalid_password: 'auth.confirmWrongPassword',
  email_not_confirmed: 'auth.emailNotConfirmed',
  rate_limited: 'auth.rateLimited',
  signup_disabled: 'auth.signupDisabled',
  user_exists: 'auth.userExists',
  address_taken: 'auth.addressTaken',
  invalid_email: 'auth.invalidEmail',
  weak_password: 'auth.passwordTooShort',
  code_used: 'auth.codeUsed',
  invalid_code: 'auth.invalidCode',
  locked: 'auth.accountLocked',
  challenge_expired: 'auth.challengeExpired',
  invalid_token: 'auth.linkInvalid',
  network: 'auth.network',
};

export const authErrorMessage = (error, t) => {
  // Names the address the server is set up for, which the app cannot know
  if (error.code === 'invalid_origin') return error.message;
  return t(KEYS[error.code] ?? 'auth.actionFailed');
};
