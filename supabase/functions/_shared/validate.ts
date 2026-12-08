const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

// Single plain address only: exactly one @, no whitespace, list separators, angle brackets or quotes.
export function isValidEmail(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 254) return false;
  if (/[\s,;<>"\\()\[\]\u0000-\u001f]/.test(v)) return false;
  const parts = v.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return local.length > 0 && domain.length > 0 && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}
