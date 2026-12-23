import { useEffect, useRef } from 'react';
import { createLocalStorageAdapter } from './localStoragePersist';
import { createFileSystemAdapter } from './fileSystemPersist';

// Unified persistence dispatcher for local-disk targets (localStorage / FileSystem).
// Cloud sync lives in useCloudSync and is wired separately — it is not an adapter
// because it owns bidirectional state (Pending flushes, Echo filter) that has no
// analogue in the disk adapters.
const createAdapter = (storageType, { fileHandle, setSaveStatus, includeHistoryInFile, opened }) => {
  switch (storageType) {
    case 'local': return createLocalStorageAdapter(setSaveStatus);
    case 'file':  return createFileSystemAdapter(fileHandle, setSaveStatus, includeHistoryInFile, opened);
    default:      return null;
  }
};

export const usePersistence = ({
  state,
  storageType,
  fileHandle,
  setSaveStatus,
  initialLoadDone,
  includeHistoryInFile,
  historyRef,
  openedFile,
}) => {
  const adapterRef = useRef(null);
  const savedStateRef = useRef(null);

  // An entry committed while leaving (useUndoRedo) never reaches the save effect
  const saveLateHistory = (adapter) => {
    const saved = savedStateRef.current;
    if (!saved || !historyRef || saved.history === historyRef.current) return;
    savedStateRef.current = { ...saved, history: historyRef.current };
    adapter?.save(savedStateRef.current);
  };

  // Declared before the save effect, so that effect already sees the new adapter.
  // The cleanup writes a pending save to the target it was scheduled for, on a
  // change of target and on unmount. A file write keeps running after unmount.
  useEffect(() => {
    // The handle and the loaded state arrive in the same render
    const opened = openedFile && openedFile.handle === fileHandle ? { content: openedFile.content, state } : null;
    const adapter = createAdapter(storageType, { fileHandle, setSaveStatus, includeHistoryInFile, opened });
    adapterRef.current = adapter;
    savedStateRef.current = null;
    return () => {
      saveLateHistory(adapter);
      adapter?.flush();
      adapter?.destroy();
    };
  }, [storageType, fileHandle, includeHistoryInFile]);

  const { projectId, projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history } = state;
  // An opened project counts as stored before its first save
  useEffect(() => { adapterRef.current?.watch?.(projectId); }, [projectId, storageType]);

  useEffect(() => {
    if (!initialLoadDone?.current) return;
    savedStateRef.current = state;
    adapterRef.current?.save(state);
  }, [projectId, projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history]);

  useEffect(() => {
    const flush = () => adapterRef.current?.flush();
    // The history write to IndexedDB is asynchronous: started here, not guaranteed
    const leave = () => { saveLateHistory(adapterRef.current); flush(); };
    window.addEventListener('beforeunload', leave);
    window.addEventListener('pagehide', leave);
    window.addEventListener('focus', flush);
    return () => {
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('focus', flush);
    };
  }, []);
};
