// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, fireEvent, cleanup } from '@testing-library/react';
import AddTeamModal from './AddTeamModal';
import AuthModal from './auth/AuthModal';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import ExportDialog from './ExportDialog';
import HistoryModal from './HistoryModal';
import IncludeHistoryDialog from './IncludeHistoryDialog';
import InfoModal from './InfoModal';
import NewProjectDialog from './NewProjectDialog';
import OpenProjectDialog from './OpenProjectDialog';
import PasswordConfirmModal from './PasswordConfirmModal';
import ShareProjectModal from './share/ShareProjectModal';
import TaskOverviewModal from './TaskOverviewModal';
import TeamDetailModal from './TeamDetailModal';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

afterEach(cleanup);

const team = { id: 't1', name: 'Team' };
const slateBlur = 'backdrop-blur-sm bg-slate-900/40';
const frame = 'fixed flex inset-0 items-center justify-center';

// Stacking order and look of every full-screen dialog
const dialogs = [
  { name: 'PasswordConfirmModal', Dialog: PasswordConfirmModal, props: { open: true }, z: 100, backdrop: 'backdrop-blur-sm bg-black/40', separateBackdrop: true },
  { name: 'ExportDialog', Dialog: ExportDialog, props: { show: true }, z: 200, backdrop: slateBlur, testId: 'export-dialog', role: 'dialog', ariaModal: 'true' },
  { name: 'HistoryModal', Dialog: HistoryModal, props: { show: true, history: [], tasks: [] }, z: 200, backdrop: slateBlur, role: 'dialog', ariaModal: 'true' },
  { name: 'InfoModal', Dialog: InfoModal, props: { show: true, version: '1', packageName: 'planner' }, z: 200, backdrop: slateBlur, testId: 'info-modal' },
  { name: 'NewProjectDialog', Dialog: NewProjectDialog, props: { show: true }, z: 200, backdrop: slateBlur },
  { name: 'OpenProjectDialog', Dialog: OpenProjectDialog, props: { show: true, localProjects: [] }, z: 200, backdrop: slateBlur },
  { name: 'ShareProjectModal', Dialog: ShareProjectModal, props: { show: true, projectId: 'p1', onGetMembers: async () => [] }, z: 200, backdrop: slateBlur, testId: 'share-modal' },
  { name: 'IncludeHistoryDialog', Dialog: IncludeHistoryDialog, props: { show: true }, z: 300, backdrop: 'backdrop-blur-sm bg-black/40', role: 'dialog', ariaModal: 'true' },
  { name: 'AddTeamModal', Dialog: AddTeamModal, props: { show: true }, z: 400, backdrop: slateBlur },
  { name: 'TaskOverviewModal', Dialog: TaskOverviewModal, props: { show: true, team, tasks: [] }, z: 400, backdrop: slateBlur },
  { name: 'TeamDetailModal', Dialog: TeamDetailModal, props: { show: true, team }, z: 400, backdrop: slateBlur },
  { name: 'DeleteConfirmDialog', Dialog: DeleteConfirmDialog, props: { show: true }, z: 500, backdrop: 'bg-black/40', testId: 'confirm-modal' },
  { name: 'AuthModal', Dialog: AuthModal, props: { show: true }, z: 600, backdrop: slateBlur, testId: 'auth-modal' },
];

const Z_CLASS = /^z-\[?(\d+)\]?$/;
const classes = (element) => element.className.split(/\s+/).filter(Boolean);
const sorted = (list) => [...list].sort().join(' ');

const layerOf = async ({ Dialog, props }) => {
  let container;
  await act(async () => { ({ container } = render(<Dialog {...props} />)); });
  const z = Number(classes(container.firstElementChild).find(c => Z_CLASS.test(c)).match(Z_CLASS)[1]);
  cleanup();
  return z;
};

describe('dialog shells', () => {
  // AuthModal opens by itself for the 2FA challenge and a password recovery
  it('should open AuthModal above every other dialog', async () => {
    const account = await layerOf(dialogs.find(d => d.name === 'AuthModal'));
    for (const dialog of dialogs.filter(d => d.name !== 'AuthModal')) {
      expect(account, dialog.name).toBeGreaterThan(await layerOf(dialog));
    }
  });

  it.each(dialogs)('should keep layer, backdrop and attributes of $name', async ({ Dialog, props, z, backdrop, separateBackdrop, testId = null, role = null, ariaModal = null }) => {
    const onClose = vi.fn();
    let container;
    await act(async () => { ({ container } = render(<Dialog {...props} onClose={onClose} onCancel={onClose} />)); });

    expect(container.children).toHaveLength(1);
    const root = container.firstElementChild;
    const zClasses = classes(root).filter(c => Z_CLASS.test(c));
    expect(zClasses.map(c => Number(c.match(Z_CLASS)[1]))).toEqual([z]);

    const rest = sorted(classes(root).filter(c => !Z_CLASS.test(c)));
    if (separateBackdrop) {
      expect(rest).toBe(frame);
      expect(root.children).toHaveLength(2);
      expect(sorted(classes(root.firstElementChild))).toBe(sorted(['absolute', 'inset-0', ...backdrop.split(' ')]));
    } else {
      expect(rest).toBe(sorted([...frame.split(' '), 'p-4', ...backdrop.split(' ')]));
      expect(root.children).toHaveLength(1);
    }

    expect(root.getAttribute('data-testid')).toBe(testId);
    expect(root.getAttribute('role')).toBe(role);
    expect(root.getAttribute('aria-modal')).toBe(ariaModal);

    fireEvent.click(separateBackdrop ? root.firstElementChild : root);
    expect(onClose).toHaveBeenCalledTimes(separateBackdrop ? 1 : 0);
  });
});
