import { describe, it, expect } from 'vitest';
import { base64UrlToBytes, bytesToBase64Url, isAppleMobile } from './pushUtils';

describe('pushUtils', () => {
  it('converts base64url without padding in both directions', () => {
    const bytes = new Uint8Array([251, 255, 190, 1]);

    expect(bytesToBase64Url(bytes.buffer)).toBe('-_--AQ');
    expect(base64UrlToBytes('-_--AQ')).toEqual(bytes);
  });

  it('recognises iPhones and iPads, but no Mac', () => {
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (iPhone)', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0 })).toBe(false);
  });
});
