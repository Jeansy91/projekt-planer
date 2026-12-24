// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import i18n from '../i18n';
import Dashboard from './Dashboard';
import LandingPage from './LandingPage';
import ProjectHeader from './ProjectHeader';
import SettingsPage from './settings/SettingsPage';
import { getInitials } from '../utils/avatarUtils';
import en from '../locales/en.json';

const user = { id: 'u1', email: 'ada.lovelace@example.com' };

const Path = () => <output data-testid="path">{useLocation().pathname}</output>;

const PAGES = {
  dashboard: (props) => <Dashboard user={user} cloudProjects={[]} localProjects={[]} {...props} />,
  landing: (props) => <LandingPage {...props} />,
  header: (props) => <ProjectHeader user={user} isSupabaseConfigured projectId="abcdefgh1234" projectTitle="P" storageType="local" {...props} />,
  settings: (props) => <SettingsPage user={user} onGetMfaFactors={async () => []} {...props} />,
};

const setup = async (page, overrides = {}) => {
  const props = { theme: 'light', onThemeChange: vi.fn(), onSignOut: vi.fn(), onSettings: vi.fn(), ...overrides };
  const Page = PAGES[page];
  let view;
  await act(async () => {
    view = render(<MemoryRouter initialEntries={['/start']}>{Page(props)}<Path /></MemoryRouter>);
  });
  return { ...view, props };
};

const click = async (element) => { await act(async () => { fireEvent.click(element); }); };
const clickOutside = async () => { await act(async () => { fireEvent.mouseDown(document.body); }); };
const pressEscape = async (element) => { await act(async () => { fireEvent.keyDown(element, { key: 'Escape' }); }); };

const languageTrigger = () => screen.getByText('EN', { selector: 'button > span' }).closest('button');
const option = (label) => screen.queryByText(label, { exact: false, selector: 'button, button span' })?.closest('button') ?? null;
const accountTrigger = () => screen.getByRole('button', { name: en.a11y.accountMenu });

beforeEach(async () => { await i18n.changeLanguage('en'); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(Object.keys(PAGES))('language menu on %s', (page) => {
  it('should open and close with its button', async () => {
    await setup(page);
    expect(option('Deutsch')).toBeNull();
    await click(languageTrigger());
    expect(option('Deutsch')).not.toBeNull();
    expect(option('English').className).toContain('text-blue-700');
    expect(option('Deutsch').className).not.toContain('text-blue-700');
    await click(languageTrigger());
    expect(option('Deutsch')).toBeNull();
  });

  it('should change the language and close', async () => {
    await setup(page);
    const trigger = languageTrigger();
    await click(trigger);
    await click(option('Deutsch'));
    expect(i18n.language).toBe('de');
    expect(option('English')).toBeNull();
    expect(trigger.textContent).toBe('DE');
  });

  it('should ignore Escape', async () => {
    await setup(page);
    await click(languageTrigger());
    await pressEscape(option('Deutsch'));
    expect(option('Deutsch')).not.toBeNull();
  });
});

describe.each(['header', 'settings'])('language menu dismissal on %s', (page) => {
  it('should close on a click outside', async () => {
    await setup(page);
    await click(languageTrigger());
    await clickOutside();
    expect(option('Deutsch')).toBeNull();
  });
});

describe.each(['dashboard', 'landing'])('language menu dismissal on %s', (page) => {
  it('should stay open on a click outside', async () => {
    await setup(page);
    await click(languageTrigger());
    await clickOutside();
    expect(option('Deutsch')).not.toBeNull();
  });
});

describe.each([
  ['dashboard', 'listbox'],
  ['header', 'true'],
  ['settings', 'listbox'],
])('language menu ARIA on %s', (page, popup) => {
  it('should describe the button and the options', async () => {
    await setup(page);
    const trigger = languageTrigger();
    expect(trigger.getAttribute('aria-label')).toBe(en.a11y.languageMenu);
    expect(trigger.getAttribute('aria-haspopup')).toBe(popup);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: en.a11y.languageMenu });
    const options = within(list).getAllByRole('option');
    expect(options.map(o => o.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  });
});

describe('language menu ARIA on landing', () => {
  it('should have no ARIA attributes', async () => {
    await setup('landing');
    const trigger = languageTrigger();
    await click(trigger);
    expect(trigger.getAttributeNames().filter(n => n.startsWith('aria-'))).toEqual([]);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
  });
});

describe('language menu test ids', () => {
  it('should be set on the header only', async () => {
    await setup('header');
    await click(screen.getByTestId('language-toggle'));
    expect(screen.getByTestId('language-menu').textContent).toContain(en.language.title);
    expect(screen.getByTestId('lang-option-de')).toBeTruthy();
    expect(screen.getByTestId('lang-option-en')).toBeTruthy();
  });

  it.each(['dashboard', 'landing', 'settings'])('should be absent on %s', async (page) => {
    await setup(page);
    await click(languageTrigger());
    expect(screen.queryByTestId('language-toggle')).toBeNull();
    expect(screen.queryByTestId('language-menu')).toBeNull();
    expect(screen.queryByText(en.language.title)).toBeNull();
  });
});

describe.each(Object.keys(PAGES))('theme toggle on %s', (page) => {
  it.each([['light', 'dark'], ['dark', 'system'], ['system', 'light']])('should switch from %s to %s', async (theme, next) => {
    const { props } = await setup(page, { theme });
    const toggle = screen.getByRole('button', { name: en.settings.display.theme });
    expect(toggle.getAttribute('title')).toBe(page === 'header' ? en.settings.display.theme : null);
    await click(toggle);
    expect(props.onThemeChange).toHaveBeenCalledWith(next);
  });
});

describe.each(['dashboard', 'landing', 'header'])('theme toggle without handler on %s', (page) => {
  it('should be hidden', async () => {
    await setup(page, { onThemeChange: undefined });
    expect(screen.queryByRole('button', { name: en.settings.display.theme })).toBeNull();
  });
});

describe.each([
  ['dashboard', [en.settings.title, en.auth.signOut], user.email, user.email],
  ['header', [en.settings.title, en.auth.signOut], 'ada.lovelace', user.email],
  ['settings', [en.auth.signOut], 'ada.lovelace', 'ada.lovelace'],
])('account menu on %s', (page, entries, label, avatarName) => {
  const items = () => screen.queryAllByRole('menuitem').map(i => i.textContent);

  it('should open, list its entries and close', async () => {
    await setup(page);
    const trigger = accountTrigger();
    expect(trigger.getAttribute('aria-haspopup')).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(items()).toEqual(entries);
    await click(trigger);
    expect(items()).toEqual([]);
  });

  it('should close on a click outside but not on Escape', async () => {
    await setup(page);
    await click(accountTrigger());
    await pressEscape(screen.getByRole('menu'));
    expect(items()).toEqual(entries);
    await clickOutside();
    expect(items()).toEqual([]);
  });

  it('should sign out and close', async () => {
    const { props } = await setup(page);
    await click(accountTrigger());
    await click(screen.getByRole('menuitem', { name: en.auth.signOut }));
    expect(props.onSignOut).toHaveBeenCalledTimes(1);
    expect(items()).toEqual([]);
    expect(screen.getByTestId('path').textContent).toBe(page === 'settings' ? '/' : '/start');
  });

  it('should show the user name and initials', async () => {
    await setup(page);
    expect(accountTrigger().querySelector('.hidden').textContent).toBe(label);
    expect(accountTrigger().querySelector('span[aria-hidden]').textContent).toBe(getInitials(avatarName));
    expect(accountTrigger().getAttribute('data-testid')).toBe(page === 'header' ? 'auth-btn' : null);
  });

  it('should use the avatar picture with the name as alt text', async () => {
    const base = 'https://sb.example.com';
    vi.stubGlobal('__ENV', { SUPABASE_PROJECT_URL: base });
    await setup(page, { profile: { avatar_url: `${base}/storage/v1/object/public/avatars/a.png` } });
    expect(accountTrigger().querySelector('img').getAttribute('alt')).toBe(avatarName);
  });
});

describe('account menu settings entry', () => {
  it('should navigate to the settings from the dashboard', async () => {
    await setup('dashboard');
    await click(accountTrigger());
    await click(screen.getByRole('menuitem', { name: en.settings.title }));
    expect(screen.getByTestId('path').textContent).toBe('/settings');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('should call the handler from the header', async () => {
    const { props } = await setup('header');
    await click(accountTrigger());
    await click(screen.getByRole('menuitem', { name: en.settings.title }));
    expect(props.onSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('overflow menu on header', () => {
  it('should close on a click outside', async () => {
    await setup('header');
    await click(screen.getByTestId('main-menu-btn'));
    expect(screen.getByTestId('main-menu')).toBeTruthy();
    await clickOutside();
    expect(screen.queryByTestId('main-menu')).toBeNull();
  });
});
