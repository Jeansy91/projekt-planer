import { describe, it, expect } from 'vitest';
import de from '../locales/de.json';
import en from '../locales/en.json';
import { securityErrorMessage } from './securityErrorMessage';

describe.each([['de', de], ['en', en]])('securityErrorMessage (%s)', (_lang, locale) => {
  const t = (key) => key.split('.').reduce((node, part) => node[part], locale);

  it('explains a wrong password', () => {
    expect(securityErrorMessage('invalid_password', t)).toBe(locale.settings.security.wrongPassword);
  });

  it.each(['Unauthorized', 'Edge Function returned a non-2xx status code', undefined])(
    'uses the generic text for %s',
    (code) => {
      expect(locale.settings.security.actionFailed).toBeTruthy();
      expect(securityErrorMessage(code, t)).toBe(locale.settings.security.actionFailed);
    },
  );
});
