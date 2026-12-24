import { useRef, useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loadFileHandle, saveFileHandle } from '../data/historyDB';
import { dropNavigationSeed, seedFileReopen } from '../utils/navigationSeed';

export const useCloudBoot = ({
  urlProjectId, user, sbProject, authLoading, isSupabaseConfigured, isCloudAvailable, isCloudAvailabilityChecked,
  setProjectId, setProjectTitle, setTasks, setTeams,
  setUnassignedGroupCollapsed, setViewStartDate, setWeeksShown,
  setCloudOwnerId, setProjectRole, setStorageType,
  viewStartDateIso, openProject, newProject, importFromJson, setFileHandle,
  onAskIncludeHistory,
  onFileOpened,
  suppressDetection,
  seedTitleBaseline,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const urlBootDone = useRef(false);
  // True from the first render of a project URL until every state update of the
  // boot has been applied, so nothing is editable while the project is half loaded.
  const [isProjectLoading, setIsProjectLoading] = useState(() => {
    const s = location.state;
    return !!urlProjectId && !(s?.newLocal || s?.importedJson || s?.newFile || s?.openFileData);
  });
  const [loadFailed, setLoadFailed] = useState(false);
  // Set when an opened file cannot be read again; without a handle it has to be picked anew
  const [lostFile, setLostFile] = useState(null);

  const reopenFile = async () => {
    let handle = null;
    try {
      handle = await loadFileHandle(urlProjectId);
      if (handle && await handle.queryPermission({ mode: 'readwrite' }) === 'granted') {
        const content = JSON.parse(await (await handle.getFile()).text());
        importFromJson(content, urlProjectId);
        setFileHandle(handle);
        onFileOpened?.(handle, content);
        setStorageType('file');
        setIsProjectLoading(false);
        return;
      }
    } catch (error) {
      console.error('Reading the file again failed:', error);
    }
    setLostFile({ handle });
    setIsProjectLoading(false);
  };

  // Written and kept at once, so a reload right after creating finds a readable file
  const keepNewFile = async (handle) => {
    try {
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify({ projectTitle: t('project.newTitle'), tasks: [], teams: [] }, null, 2));
      await writable.close();
      await saveFileHandle(urlProjectId, handle);
    } catch (error) {
      console.warn('Keeping the new file failed:', error);
    }
    seedFileReopen(urlProjectId);
  };

  useEffect(() => {
    if (urlBootDone.current || !urlProjectId) return;

    // Try loading as local project first. location.state survives a reload, so a
    // stored project must win over it or the reload would overwrite or duplicate it.
    if (openProject(urlProjectId)) {
      dropNavigationSeed(urlProjectId);
      urlBootDone.current = true;
      setIsProjectLoading(false);
      setStorageType('local');
      return;
    }

    // Handle new local project from landing page
    if (location.state?.newLocal) {
      urlBootDone.current = true;
      suppressDetection?.();
      setProjectId(urlProjectId);
      setProjectTitle(t('project.newTitle'));
      setTasks([]);
      setTeams([]);
      setStorageType('local');
      return;
    }

    // Handle imported JSON file from landing page
    if (location.state?.importedJson) {
      urlBootDone.current = true;
      importFromJson(location.state.importedJson, urlProjectId);
      setStorageType('local');
      return;
    }

    // Handle new file system project from landing/dashboard
    if (location.state?.newFile) {
      urlBootDone.current = true;
      newProject('fileSystem', urlProjectId).then(async handle => {
        if (handle) {
          setStorageType('file');
          // Asked once the file is kept: a reload from then on finds it again
          await keepNewFile(handle);
          onAskIncludeHistory?.();
        }
        else { navigate('/', { replace: true }); }
      });
      return;
    }

    // Handle pre-picked file from landing/dashboard
    if (location.state?.openFileData) {
      urlBootDone.current = true;
      const handle = window.__pendingFileHandle;
      delete window.__pendingFileHandle;
      if (handle) {
        importFromJson(location.state.openFileData, urlProjectId);
        // Restore file handle for auto-save
        setFileHandle(handle);
        onFileOpened?.(handle, location.state.openFileData);
        setStorageType('file');
      } else {
        // After a reload the state still holds the content as it was when opened: never show that
        setIsProjectLoading(true);
        reopenFile();
      }
      return;
    }

    // Try loading as cloud project (needs auth)
    if (!sbProject || !user) {
      // No cloud support and not a local project → redirect home
      if (!isSupabaseConfigured) { navigate('/', { replace: true }); return; }
      // Auth still loading → wait for it to resolve
      if (authLoading) return;
      // Auth loaded but no user → redirect to home with project param to prompt login/registration
      navigate(`/?project=${urlProjectId}`, { replace: true });
      return;
    }
    if (!isCloudAvailabilityChecked) return;
    if (!isCloudAvailable) {
      navigate('/', { replace: true });
      return;
    }
    urlBootDone.current = true;
    setIsProjectLoading(true);
    sbProject.loadProject(urlProjectId).then(async (data) => {
      if (!data) { navigate('/', { replace: true }); return; }

      // Load per-user view settings (zoom, scroll position, collapsed teams)
      const userSettings = await sbProject.loadUserProjectSettings(urlProjectId);

      let loadedTeams = data.teams;
      if (userSettings) {
        // Apply user-specific collapsed state to teams
        const collapsedSet = new Set(userSettings.collapsedTeamIds || []);
        loadedTeams = loadedTeams.map(t => ({ ...t, collapsed: collapsedSet.has(t.id) }));
        setUnassignedGroupCollapsed(userSettings.unassignedCollapsed || false);
        setViewStartDate(userSettings.viewStartDate || viewStartDateIso);
        setWeeksShown(userSettings.weeksShown || 12);
      } else {
        // No user settings yet — use project defaults
        setUnassignedGroupCollapsed(data.unassignedGroupCollapsed || false);
        setViewStartDate(data.viewStartDate || viewStartDateIso);
        setWeeksShown(data.weeksShown || 12);
      }

      // Tell Cloud sync which title the DB holds, so a rename made while the
      // project was loading is flushed instead of adopted as the baseline.
      seedTitleBaseline?.(data.id, data.title);
      // Apply everything in one batch so a half loaded project is never shown.
      suppressDetection?.();
      setProjectId(data.id);
      setProjectTitle(data.title);
      setCloudOwnerId(data.ownerId);
      setProjectRole(data.role);
      setTeams(loadedTeams);
      setTasks(data.tasks);
      // density is loaded by useUserDensity hook, not from project
      setStorageType('cloud');
      setIsProjectLoading(false);
    }).catch((err) => {
      console.error('loadProject failed:', err);
      setLoadFailed(true);
      setIsProjectLoading(false);
    });
  }, [urlProjectId, user, sbProject, authLoading, isCloudAvailable, isCloudAvailabilityChecked]);

  return { isProjectLoading, loadFailed, lostFile };
};
