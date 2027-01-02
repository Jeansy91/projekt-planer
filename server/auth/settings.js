// The choices a user notices, and the limits, in one place.

// A session ends after this time without use
export const SESSION_IDLE_SECONDS = 30 * 24 * 60 * 60;
// How often the end of a session in use is moved forward
export const SESSION_REFRESH_SECONDS = 24 * 60 * 60;

export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;

// Wrong 2FA codes until the account is locked, and for how long. Only someone
// who knows the password can count towards it (see twoFactorSignIn)
export const CODE_LOCK_ATTEMPTS = 10;
export const CODE_LOCK_SECONDS = 15 * 60;

export const RESET_LINK_SECONDS = 60 * 60;
export const CONFIRM_LINK_SECONDS = 24 * 60 * 60;
// To a new address of an account
export const CHANGE_LINK_SECONDS = 24 * 60 * 60;

// [attempts, seconds]. Fixed windows: a refusal ends by itself after at most the
// window, also when everybody shares the address of a proxy
export const LIMITS = {
  // Per client address
  signIn: [10, 60],
  code: [10, 60],
  signUp: [10, 60],
  token: [20, 60],
  mailAddress: [20, 10 * 60],
  // Per mailbox, each kind of mail on its own
  mailbox: [3, 15 * 60],
  // Per account: the password asked again for a change, and the code of a reset
  password: [10, 10 * 60],
  resetCode: [10, 15 * 60],
  // Per account: the password that confirms a new address
  confirmPassword: [10, 15 * 60],
  // Per account: mails to new addresses
  changeMail: [5, 60 * 60],
  // Per inviting account: invitation mails, to whatever address
  inviteMail: [30, 60 * 60],
};
