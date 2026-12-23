const DEBOUNCE_MS = 1000;

export const createFileSystemAdapter = (fileHandle, setSaveStatus, includeHistory = false) => {
  let timer = null;
  let latestState = null;
  let latestWrite = 0;

  const writeNow = async () => {
    if (!latestState || !fileHandle) return;
    const { projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density, history } = latestState;
    // A slow write may settle after a newer one, whose result then counts
    const write = ++latestWrite;
    // A failed save stays reported until a later one succeeds
    setSaveStatus(prev => (prev === 'error' ? prev : 'saving'));
    try {
      const payload = { projectTitle, tasks, teams, unassignedGroupCollapsed, viewStartDate, weeksShown, density };
      if (includeHistory && history) {
        payload.history = history;
      }
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
      if (write !== latestWrite) return;
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus(prev => (prev === 'saved' ? 'idle' : prev)), 2000);
    } catch {
      if (write === latestWrite) setSaveStatus('error');
    }
  };

  return {
    save(state) {
      latestState = state;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { writeNow(); timer = null; }, DEBOUNCE_MS);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; writeNow(); }
    },
    destroy() {
      if (timer) { clearTimeout(timer); timer = null; }
    },
  };
};
