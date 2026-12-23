// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useCloudBoot } from './useCloudBoot';

const storedHandle = vi.hoisted(() => ({ current: null }));
vi.mock('../data/historyDB', () => ({ loadFileHandle: async () => storedHandle.current }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k) => k }) }));

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const setup = ({ sbProject, openProject = () => false, importFromJson = vi.fn(), state, suppressDetection } = {}) => {
  const calls = [];
  const rec = (name) => (...args) => calls.push([name, ...args]);
  const params = {
    urlProjectId: 'p1', user: { id: 'u1' }, sbProject, authLoading: false,
    isSupabaseConfigured: true, isCloudAvailable: true, isCloudAvailabilityChecked: true,
    setProjectId: rec('setProjectId'), setProjectTitle: rec('setProjectTitle'),
    setTasks: rec('setTasks'), setTeams: rec('setTeams'),
    setUnassignedGroupCollapsed: rec('setUnassignedGroupCollapsed'),
    setViewStartDate: rec('setViewStartDate'), setWeeksShown: rec('setWeeksShown'),
    setCloudOwnerId: rec('setCloudOwnerId'), setProjectRole: rec('setProjectRole'),
    setStorageType: rec('setStorageType'),
    viewStartDateIso: '2025-01-06', openProject, newProject: vi.fn(), importFromJson,
    setFileHandle: vi.fn(), seedTitleBaseline: rec('seedTitleBaseline'),
    suppressDetection,
  };
  const wrapper = ({ children }) => (
    <MemoryRouter initialEntries={[{ pathname: '/project/p1', state }]}>{children}</MemoryRouter>
  );
  const hook = renderHook(() => useCloudBoot(params), { wrapper });
  return { ...hook, calls };
};

const project = { id: 'p1', title: 'T', ownerId: 'o', role: 'editor', teams: [], tasks: [] };

describe('useCloudBoot loading state', () => {
  it('should_suppress_detection_only_when_the_loaded_project_is_applied', async () => {
    const settings = deferred();
    const sbProject = { loadProject: async () => project, loadUserProjectSettings: () => settings.promise };
    const suppressDetection = vi.fn();
    setup({ sbProject, suppressDetection });

    await act(async () => {});
    expect(suppressDetection).not.toHaveBeenCalled();
    await act(async () => { settings.resolve(null); });
    expect(suppressDetection).toHaveBeenCalledOnce();
  });

  it('should_report_loading_until_all_cloud_state_is_applied', async () => {
    const load = deferred();
    const settings = deferred();
    const sbProject = { loadProject: () => load.promise, loadUserProjectSettings: () => settings.promise };
    const { result, calls } = setup({ sbProject });
    expect(result.current.isProjectLoading).toBe(true);

    await act(async () => { load.resolve(project); });
    expect(result.current.isProjectLoading).toBe(true);
    expect(calls.find(([n]) => n === 'setProjectTitle')).toBeUndefined();

    await act(async () => { settings.resolve(null); });
    expect(result.current.isProjectLoading).toBe(false);
    const names = calls.map(([n]) => n);
    expect(names.indexOf('seedTitleBaseline')).toBeLessThan(names.indexOf('setProjectId'));
    expect(calls).toContainEqual(['setProjectTitle', 'T']);
    expect(calls).toContainEqual(['setStorageType', 'cloud']);
  });

  it('should_report_a_failed_load_without_applying_any_state', async () => {
    const load = deferred();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, calls } = setup({ sbProject: { loadProject: () => load.promise } });
    expect(result.current.isProjectLoading).toBe(true);
    expect(result.current.loadFailed).toBe(false);
    await act(async () => { load.reject(new Error('boom')); });
    expect(result.current.isProjectLoading).toBe(false);
    expect(result.current.loadFailed).toBe(true);
    // Without a storage type neither autosave, Cloud sync nor history runs
    expect(calls).toEqual([]);
  });

  it('should_not_report_a_failure_for_a_project_that_does_not_exist', async () => {
    const { result } = setup({ sbProject: { loadProject: async () => null } });
    await act(async () => {});
    expect(result.current.loadFailed).toBe(false);
  });

  it('should_not_report_loading_for_a_local_project', () => {
    const { result } = setup({ sbProject: {}, openProject: () => true });
    expect(result.current.isProjectLoading).toBe(false);
  });

  it('should_not_report_loading_for_a_new_local_project', () => {
    const { result } = setup({ sbProject: {}, state: { newLocal: true } });
    expect(result.current.isProjectLoading).toBe(false);
  });
});

describe('useCloudBoot reload with leftover navigation state', () => {
  it('should_prefer_the_stored_project_over_newLocal_state', () => {
    const { calls } = setup({ sbProject: {}, openProject: () => true, state: { newLocal: true } });
    expect(calls).toEqual([['setStorageType', 'local']]);
  });

  it('should_prefer_the_stored_project_over_importedJson_state', () => {
    const importFromJson = vi.fn();
    setup({ sbProject: {}, openProject: () => true, importFromJson, state: { importedJson: { tasks: [] } } });
    expect(importFromJson).not.toHaveBeenCalled();
  });

  it.each(['importedJson', 'openFileData'])('should_import_%s_under_the_url_id', (key) => {
    const importFromJson = vi.fn();
    const content = { tasks: [] };
    if (key === 'openFileData') window.__pendingFileHandle = {};
    setup({ sbProject: {}, importFromJson, state: { [key]: content } });
    expect(importFromJson).toHaveBeenCalledWith(content, 'p1');
  });
});

describe('useCloudBoot reload of an opened file', () => {
  const state = { openFileData: { projectTitle: 'When opened' } };
  const fileHandle = (permission, content) => ({
    queryPermission: async () => permission,
    getFile: async () => ({ text: async () => JSON.stringify(content) }),
  });
  const reload = async (handle) => {
    storedHandle.current = handle;
    const importFromJson = vi.fn();
    const hook = setup({ sbProject: {}, importFromJson, state });
    await act(async () => {});
    return { ...hook, importFromJson };
  };

  it('should_read_the_file_again_when_access_is_still_granted', async () => {
    const { importFromJson, calls, result } = await reload(fileHandle('granted', { projectTitle: 'On disk' }));
    expect(importFromJson).toHaveBeenCalledExactlyOnceWith({ projectTitle: 'On disk' }, 'p1');
    expect(calls).toContainEqual(['setStorageType', 'file']);
    expect(result.current.lostFile).toBeNull();
    expect(result.current.isProjectLoading).toBe(false);
  });

  it.each([
    ['access_expired', fileHandle('prompt')],
    ['handle_is_gone', null],
  ])('should_show_nothing_of_the_old_content_when_the_%s', async (_, handle) => {
    const { importFromJson, calls, result } = await reload(handle);
    expect(importFromJson).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(result.current.lostFile).toEqual({ handle });
    expect(result.current.isProjectLoading).toBe(false);
  });
});
