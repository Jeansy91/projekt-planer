// Error messages can carry tokens, push endpoints or mail addresses
export const redact = (text) => String(text)
  .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<token>')
  .replace(/https?:\/\/[^\s)'"]+/g, '<url>')
  .replace(/[^\s@'"<>(),;:=]+@[^\s@'"<>(),;]+/g, '<address>');

export const logError = (label, error) => console.error(label, redact(error?.message ?? error));
