const isShowing = (projectId) => window.location.pathname.endsWith(`/project/${projectId}`);

// A created file must be read again after a reload, like an opened one, not asked for anew
export const seedFileReopen = (projectId) => {
  if (!isShowing(projectId)) return;
  window.history.replaceState({ ...window.history.state, usr: { openFileData: true } }, '');
};

// `newLocal` / `importedJson` in history.state create a project that is not stored
// yet and survive a reload. Once it is stored they must go, or a reload after it
// was deleted elsewhere would create it again. React Router keeps its state under
// `usr`; replacing it directly neither navigates nor reloads the project.
export const dropNavigationSeed = (projectId) => {
  // No history outside a browser
  const state = globalThis.history?.state;
  if (!state?.usr?.newLocal && !state?.usr?.importedJson) return;
  if (!isShowing(projectId)) return;
  window.history.replaceState({ ...state, usr: null }, '');
};
