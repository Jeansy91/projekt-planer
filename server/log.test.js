import { describe, it, expect } from 'vitest';
import { redact } from './log.js';

describe('redact', () => {
  it('should remove tokens, endpoints and mail addresses', () => {
    expect(redact('token eyJhbGciOi.eyJzdWIi.c2ln was refused')).toBe('token <token> was refused');
    expect(redact('fetch https://fcm.googleapis.com/fcm/send/abc failed')).toBe('fetch <url> failed');
    expect(redact('duplicate key (email)=(a.b+c@example.co.uk)')).toBe('duplicate key (email)=(<address>)');
  });
});
