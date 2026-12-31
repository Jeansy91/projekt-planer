import { describe, it, expect } from 'vitest';
import { safeAvatarUrl } from './avatarUtils';

const PROJECT = 'https://planner.example';
const USER = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';
const OK = `/avatars/v1/${USER}/${FILE}.png`;

describe('safeAvatarUrl', () => {
  it('resolves a picture path against the API', () => {
    expect(safeAvatarUrl(OK, PROJECT)).toBe(`${PROJECT}${OK}`);
    expect(safeAvatarUrl(OK, `${PROJECT}/`)).toBe(`${PROJECT}${OK}`);
    expect(safeAvatarUrl(OK, 'http://localhost:8080/api/')).toBe(`http://localhost:8080/api${OK}`);
  });

  it('rejects foreign https URLs (tracking pixel)', () => {
    expect(safeAvatarUrl('https://evil.example/pixel.png', PROJECT)).toBeNull();
    expect(safeAvatarUrl(`https://evil.example${OK}`, PROJECT)).toBeNull();
    expect(safeAvatarUrl(`//evil.example${OK}`, PROJECT)).toBeNull();
    // Absolute URLs are no longer stored, not even of this server
    expect(safeAvatarUrl(`${PROJECT}${OK}`, PROJECT)).toBeNull();
    expect(safeAvatarUrl(`${PROJECT}/storage/v1/object/public/avatars/${USER}/avatar.png`, PROJECT)).toBeNull();
  });

  it('rejects javascript:, data: and blob: URLs', () => {
    expect(safeAvatarUrl('javascript:alert(1)', PROJECT)).toBeNull();
    expect(safeAvatarUrl('data:image/svg+xml,<svg/>', PROJECT)).toBeNull();
    expect(safeAvatarUrl('blob:https://planner.example/x', PROJECT)).toBeNull();
    expect(safeAvatarUrl(OK, 'javascript:alert(1)')).toBeNull();
  });

  it.each([
    `@evil.com${OK}`,
    `.evil.com${OK}`,
    `:444${OK}`,
    `\\\\evil.example${OK}`,
    `/\\evil.example${OK}`,
    ` ${OK}`,
    `${OK} `,
    `${OK}\n`,
    `${OK}?x=1`,
    `${OK}#x`,
    `${OK}/x`,
    `/avatars/v1/${USER}/../${FILE}.png`,
    `/avatars/v1/../../rest/v1/${FILE}.png`,
    `/avatars/v1/%2e%2e/${FILE}.png`,
    `/avatars/v1/${USER}/${FILE}.html`,
    `/avatars/v1/${USER}/${FILE}`,
    `/avatars/v1x/${USER}/${FILE}.png`,
    `/avatars/v1/user-1/avatar.png`,
    `/other?x=${OK}`,
    `/x${OK}`,
  ])('rejects the trick %j', (url) => {
    expect(safeAvatarUrl(url, PROJECT)).toBeNull();
  });

  it('returns null for empty or invalid values', () => {
    for (const v of [null, undefined, '', 42, {}, 'not a url']) {
      expect(safeAvatarUrl(v, PROJECT)).toBeNull();
    }
    expect(safeAvatarUrl(OK, '')).toBeNull();
    expect(safeAvatarUrl(OK, 'not a url')).toBeNull();
  });
});
