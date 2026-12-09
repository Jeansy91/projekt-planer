import { describe, it, expect } from 'vitest';
import { safeAvatarUrl } from './avatarUtils';

const PROJECT = 'https://abc.supabase.co';
const OK = `${PROJECT}/storage/v1/object/public/avatars/user-1/avatar.png?t=123`;

describe('safeAvatarUrl', () => {
  it('allows URLs from the project avatars bucket', () => {
    expect(safeAvatarUrl(OK, PROJECT)).toBe(OK);
    expect(safeAvatarUrl(OK, `${PROJECT}/`)).toBe(OK);
  });

  it('rejects foreign https URLs (tracking pixel)', () => {
    expect(safeAvatarUrl('https://evil.example/pixel.png', PROJECT)).toBeNull();
  });

  it('rejects javascript:, data: and blob: URLs', () => {
    expect(safeAvatarUrl('javascript:alert(1)', PROJECT)).toBeNull();
    expect(safeAvatarUrl('data:image/svg+xml,<svg/>', PROJECT)).toBeNull();
    expect(safeAvatarUrl('blob:https://abc.supabase.co/x', PROJECT)).toBeNull();
  });

  it('rejects prefix tricks', () => {
    expect(safeAvatarUrl('https://abc.supabase.co.evil.com/storage/v1/object/public/avatars/a.png', PROJECT)).toBeNull();
    expect(safeAvatarUrl('https://abc.supabase.co@evil.com/storage/v1/object/public/avatars/a.png', PROJECT)).toBeNull();
    expect(safeAvatarUrl('https://abc.supabase.co:444/storage/v1/object/public/avatars/a.png', PROJECT)).toBeNull();
    expect(safeAvatarUrl('http://abc.supabase.co/storage/v1/object/public/avatars/a.png', PROJECT)).toBeNull();
    expect(safeAvatarUrl(`${PROJECT}/storage/v1/object/public/avatars/../../other/a.png`, PROJECT)).toBeNull();
    expect(safeAvatarUrl(`${PROJECT}/storage/v1/object/public/avatarsx/a.png`, PROJECT)).toBeNull();
    expect(safeAvatarUrl(`${PROJECT}/other?x=/storage/v1/object/public/avatars/`, PROJECT)).toBeNull();
  });

  it('returns null for empty or invalid values', () => {
    for (const v of [null, undefined, '', 42, {}, 'not a url']) {
      expect(safeAvatarUrl(v, PROJECT)).toBeNull();
    }
    expect(safeAvatarUrl(OK, '')).toBeNull();
  });
});
