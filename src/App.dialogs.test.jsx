// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App';

const store = vi.hoisted(() => ({}));
const header = vi.hoisted(() => ({}));
const dialogs = vi.hoisted(() => ({}));

vi.mock('./hooks/useProjectStore', () => ({ useProjectStore: () => store }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key, i18n: { language: 'de' } }) }));
vi.mock('./components/ProjectHeader', () => ({ default: (props) => { Object.assign(header, props); return null; } }));
vi.mock('./components/CalendarHeader', () => ({ default: () => null }));
vi.mock('./components/TaskGrid', () => ({ default: () => null }));
vi.mock('./components/TaskDetailsPanel', () => ({ default: () => null }));
vi.mock('./components/dialogs', () => Object.fromEntries(
  ['DeleteConfirmDialog', 'AddTeamModal', 'TeamDetailModal', 'TaskOverviewModal', 'InfoModal',
    'HistoryModal', 'ExportDialog', 'IncludeHistoryDialog', 'AuthModal', 'ShareProjectModal']
    .map(name => [name, (props) => { dialogs[name] = props; return null; }])));

const auth = {
  user: { id: 'u' }, profile: { name: 'p' }, mfaRequired: true, passwordRecovery: true,
  checkEmailExists: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(), updatePassword: vi.fn(), updateProfile: vi.fn(),
  getMfaFactors: vi.fn(), verifyMfa: vi.fn(), retryMfaCheck: vi.fn(),
};
const sbProject = Object.fromEntries(
  ['getProfileById', 'getMembers', 'inviteMember', 'removeMember', 'updateMemberRole', 'transferOwnership',
    'getPendingInvites', 'removePendingInvite', 'updatePendingInviteRole', 'resendInvite', 'uploadProject']
    .map(name => [name, vi.fn()]));
sbProject.loadUserSettings = async () => null;

const renderApp = (authOverrides) => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  render(
    <MemoryRouter>
      <App auth={{ ...auth, ...authOverrides }} sbProject={sbProject} isCloudAvailable />
    </MemoryRouter>,
  );
};

const shown = () => ['InfoModal', 'HistoryModal', 'ExportDialog', 'IncludeHistoryDialog', 'AuthModal', 'ShareProjectModal']
  .filter(name => dialogs[name].show);

describe('App project dialogs', () => {
  beforeEach(() => {
    Object.assign(store, {
      projectId: 'local1', tasks: [], teams: [], history: [{ id: 'h' }], setTasks: vi.fn(), setSaveStatus: vi.fn(),
      suppressDetection: vi.fn(), flushPending: vi.fn(), restoreToEntry: vi.fn(), canRestoreEntry: vi.fn(() => true),
      exportProject: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    ['InfoModal', () => header.onInfo()],
    ['HistoryModal', () => header.onHistory()],
    ['ExportDialog', () => header.onExport()],
    ['IncludeHistoryDialog', () => { header.onExport(); dialogs.ExportDialog.onJson(); }],
    ['AuthModal', () => header.onAuth()],
    ['ShareProjectModal', () => header.onShare()],
  ])('should_open_and_close_only_%s', (name, open) => {
    renderApp();
    expect(shown()).toEqual([]);

    act(() => { open(); });
    expect(shown()).toEqual([name]);

    act(() => { dialogs[name].onClose(); });
    expect(shown()).toEqual([]);
  });

  it('should_pass_the_project_and_the_account_to_the_dialogs', () => {
    renderApp();

    expect(dialogs.InfoModal).toMatchObject({ version: expect.any(String), packageName: 'projekt-planer' });
    expect(dialogs.HistoryModal).toMatchObject({
      history: store.history, storageType: null, onRestoreTo: store.restoreToEntry, canRestoreTo: store.canRestoreEntry,
    });
    expect(dialogs.AuthModal).toMatchObject({
      user: auth.user, profile: auth.profile, mfaRequired: true, passwordRecovery: true,
      onCheckEmail: auth.checkEmailExists, onSignIn: auth.signInWithPassword, onSignUp: auth.signUp,
      onResetPassword: auth.resetPasswordForEmail, onUpdatePassword: auth.updatePassword,
      onUpdateProfile: auth.updateProfile, onGetMfaFactors: auth.getMfaFactors, onVerifyMfa: auth.verifyMfa,
      onRetryMfaCheck: undefined,
    });
    expect(dialogs.ShareProjectModal).toMatchObject({
      projectId: 'local1', ownerId: null, currentUserId: 'u',
      onGetOwnerProfile: sbProject.getProfileById, onGetMembers: sbProject.getMembers,
      onInvite: sbProject.inviteMember, onRemoveMember: sbProject.removeMember,
      onUpdateMemberRole: sbProject.updateMemberRole, onTransferOwnership: sbProject.transferOwnership,
      onGetPendingInvites: sbProject.getPendingInvites, onRemovePendingInvite: sbProject.removePendingInvite,
      onUpdatePendingInviteRole: sbProject.updatePendingInviteRole, onResendInvite: sbProject.resendInvite,
    });
  });

  it('should_offer_to_retry_a_failed_mfa_check', () => {
    renderApp({ mfaCheckFailed: true });

    expect(dialogs.AuthModal.onRetryMfaCheck).toBe(auth.retryMfaCheck);
  });

  it('should_sign_out_from_the_account_dialog', async () => {
    renderApp();

    await act(() => dialogs.AuthModal.onSignOut());

    expect(auth.signOut).toHaveBeenCalledOnce();
  });

  it('should_export_with_the_history_when_chosen', () => {
    renderApp();
    act(() => { header.onExport(); });
    act(() => { dialogs.ExportDialog.onJson(); });

    act(() => { dialogs.IncludeHistoryDialog.onConfirm(true); });

    expect(store.exportProject).toHaveBeenCalledWith(store.history);
    expect(shown()).toEqual([]);
  });

  it('should_not_offer_to_restore_while_the_upload_runs', () => {
    sbProject.uploadProject.mockReturnValue(new Promise(() => {}));
    renderApp();

    act(() => { header.onConvertToCloud(); });

    expect(dialogs.HistoryModal.canRestoreTo('h')).toBe(false);
    expect(store.canRestoreEntry).not.toHaveBeenCalled();
  });
});
