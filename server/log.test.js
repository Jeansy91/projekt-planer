import { describe, it, expect, vi } from 'vitest';
import { logError, redact } from './log.js';

describe('redact', () => {
  it('should remove tokens, endpoints and mail addresses', () => {
    expect(redact('token eyJhbGciOi.eyJzdWIi.c2ln was refused')).toBe('token <token> was refused');
    expect(redact('cookie __Secure-better-auth.session_token=abc.def%3D; better-auth.two_factor=2fa-x.y refused'))
      .toBe('cookie <token>; <token> refused');
    expect(redact('fetch https://fcm.googleapis.com/fcm/send/abc failed')).toBe('fetch <url> failed');
    expect(redact('duplicate key (email)=(a.b+c@example.co.uk)')).toBe('duplicate key (email)=(<address>)');
  });
});

describe('logError', () => {
  it('should keep what a client sent on the line of the message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logError('[api] GET', new Error('invalid input: "a\r\n[api] fake\u2028b\u001b[2K\u0085c"'));
    expect(spy.mock.calls).toEqual([['[api] GET', 'invalid input: "a [api] fake b [2K c"']]);
    spy.mockRestore();
  });
});
