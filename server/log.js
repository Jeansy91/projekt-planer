// Error messages can carry tokens, push endpoints or mail addresses
export const redact = (text) => String(text)
  // A token of an older version, and the cookies of the login
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<token>')
  .replace(/(?:__Secure-)?better-auth\.[\w.]+=[^\s;,'")]+/g, '<token>')
  .replace(/https?:\/\/[^\s)'"]+/g, '<url>')
  .replace(/[^\s@'"<>(),;:=]+@[^\s@'"<>(),;]+/g, '<address>');

// A line break in what a client sent must not start a line of its own
const oneLine = (text) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');

export const logError = (label, error) => console.error(oneLine(label), oneLine(redact(error?.message ?? error)));
