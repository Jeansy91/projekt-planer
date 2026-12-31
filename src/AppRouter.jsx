import { useState, useEffect, useCallback, useRef } from 'react';
import { Routes, Route, useNavigate, useLocation, useMatch } from 'react-router-dom';
import i18next from 'i18next';
import { useAuth } from './hooks/useAuth';
import { useSupabaseProject } from './hooks/useSupabaseProject';
import { useCloudAvailability } from './hooks/useCloudAvailability';
import { useConversions } from './hooks/useConversions';
import { useTheme } from './hooks/useTheme';
import { loadProjectList } from './data/localStorage';
import { saveFileHandle } from './data/historyDB';
import LandingPage from './components/LandingPage';
import Dashboard from './components/Dashboard';
import App from './App';
import SettingsPage from './components/settings';
import MyTasksPage from './components/MyTasksPage';
import ConvertNotice from './components/ConvertNotice';
import RemindersProvider from './components/RemindersProvider';
import { AuthModal } from './components/dialogs';

const AppRouter = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  const auth = useAuth();
  const { isAvailable: isCloudAvailable, isChecked: isCloudAvailabilityChecked } = useCloudAvailability();
  const { user, profile, isAuthenticated, mfaRequired, isSupabaseConfigured, passwordRecovery, mfaCheckFailed, retryMfaCheck, checkEmailExists, signInWithPassword, signUp, signOut, resetPasswordForEmail, updatePassword, updateEmail, updateProfile, uploadAvatar, removeAvatar, deleteAccount, getMfaFactors, enrollMfa, verifyMfa, unenrollMfa, verifyPassword } = auth;
  const sbProject = useSupabaseProject(user);
  const [projectLoadAttempt, setProjectLoadAttempt] = useState(0);
  const conversions = useConversions();

  // Each project gets its own page: App loads its project on mount only
  const routeProjectId = useMatch('/project/:projectId')?.params.projectId;
  const projectPage = useRef({ id: routeProjectId, instance: 0 });
  if (projectPage.current.id !== routeProjectId) {
    const { id, instance } = projectPage.current;
    const isSameProject = !!id && location.state?.convertedFrom === id;
    projectPage.current = { id: routeProjectId, instance: isSameProject ? instance : instance + 1 };
  }

  const [showAuthModal, setShowAuthModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState(null);
  const [localProjects, setLocalProjects] = useState([]);
  // The list belongs to the user it was loaded for
  const [cloudList, setCloudList] = useState({ userId: null, projects: [], failed: false });
  const isOwnList = !!user && cloudList.userId === user.id;
  const cloudLoadRun = useRef(0);
  // Kept here because App may be gone when the conversion ends: [{ id, success, title }]
  const [convertNotices, setConvertNotices] = useState([]);
  const [convertedCount, setConvertedCount] = useState(0);
  const handleConvertedAway = useCallback((success, title) => {
    setConvertNotices(prev => [...prev, { id: crypto.randomUUID(), success, title }]);
    if (success) setConvertedCount(n => n + 1);
  }, []);

  // Ref so imperative calls always use the latest sbProject instance
  const sbRef = useRef(sbProject);
  sbRef.current = sbProject;

  const clearCloudList = useCallback(() => {
    cloudLoadRun.current++;
    setCloudList({ userId: null, projects: [], failed: false });
  }, []);

  const refreshCloudProjects = useCallback(() => {
    if (!isCloudAvailable) {
      clearCloudList();
    } else if (sbRef.current && user) {
      const run = ++cloudLoadRun.current;
      sbRef.current.listProjects()
        .then((projects) => {
          if (run === cloudLoadRun.current) setCloudList({ userId: user.id, projects, failed: false });
        })
        .catch((err) => {
          console.error('listProjects failed:', err);
          if (run !== cloudLoadRun.current) return;
          setCloudList(prev => ({ userId: user.id, projects: prev.userId === user.id ? prev.projects : [], failed: true }));
        });
    }
  }, [user, isCloudAvailable]);

  // Refresh project lists when home page is shown
  useEffect(() => {
    if (location.pathname !== '/') return;
    setLocalProjects(loadProjectList());
    if (isAuthenticated) {
      refreshCloudProjects();
    } else {
      clearCloudList();
    }
  }, [location.pathname, isAuthenticated, refreshCloudProjects]);

  // A dashboard that is already open does not list the converted project yet
  useEffect(() => {
    if (convertedCount && location.pathname === '/') refreshCloudProjects();
  }, [convertedCount]);

  // After auth callback, redirect to project if invited
  useEffect(() => {
    if (!user || location.pathname !== '/') return;
    const params = new URLSearchParams(location.search);
    const redirectProject = params.get('project');
    if (redirectProject) {
      navigate(`/project/${redirectProject}`, { replace: true });
    }
  }, [user, location]);

  const handleNewLocal = useCallback((existingId) => {
    if (existingId) {
      navigate(`/project/${existingId}`);
      return existingId;
    }
    const id = crypto.randomUUID();
    navigate(`/project/${id}`, { state: { newLocal: true } });
    return id;
  }, [navigate]);

  const handleNewFile = useCallback(() => {
    const id = crypto.randomUUID();
    navigate(`/project/${id}`, { state: { newFile: true } });
    return id;
  }, [navigate]);

  const handlePickAndOpenFile = useCallback(async () => {
    try {
      const [handle] = await window.showOpenFilePicker({ types: [{ accept: { 'application/json': ['.json'] } }] });
      const file = await handle.getFile();
      const content = JSON.parse(await file.text());
      const id = crypto.randomUUID();
      // Pass file handle via transient global — cannot be serialized in navigation state
      window.__pendingFileHandle = handle;
      // Kept to read the file again after a reload
      await saveFileHandle(id, handle).catch((error) => console.warn('Storing the file handle failed:', error));
      navigate(`/project/${id}`, { state: { openFileData: content } });
      return id;
    } catch {
      return null;
    }
  }, [navigate]);

  const handleNewCloud = useCallback(async () => {
    if (!isCloudAvailable) return null;
    const title = i18next.t('project.newTitle');
    const project = await sbProject.createProject(title);
    return project?.id || null;
  }, [isCloudAvailable, sbProject]);

  const handleOpenFile = useCallback((json) => {
    const id = crypto.randomUUID();
    navigate(`/project/${id}`, { state: { importedJson: json } });
    return id;
  }, [navigate]);

  const handleDeleteCloud = useCallback(async (id) => {
    if (!isCloudAvailable) return false;
    if (!(await sbProject.deleteProject(id))) {
      // It may be gone already, deleted elsewhere
      refreshCloudProjects();
      return false;
    }
    setCloudList(prev => ({ ...prev, projects: prev.projects.filter(p => p.id !== id) }));
    return true;
  }, [isCloudAvailable, sbProject, refreshCloudProjects]);

  const handleSignOut = useCallback(async () => {
    await signOut();
    clearCloudList();
    setLocalProjects(loadProjectList());
  }, [signOut]);

  const isFileSystemApiSupported = 'showOpenFilePicker' in window;

  const homePage = isAuthenticated ? (
    <Dashboard
      user={user}
      profile={profile}
      isAuthenticated={isAuthenticated}
      isCloudAvailable={isCloudAvailable}
      onSignOut={handleSignOut}
      theme={theme}
      onThemeChange={setTheme}
      localProjects={localProjects}
      cloudProjects={isOwnList ? cloudList.projects : []}
      cloudLoadFailed={isOwnList && cloudList.failed}
      onRefreshProjects={refreshCloudProjects}
      onNewLocal={handleNewLocal}
      onNewCloud={handleNewCloud}
      onNewFile={handleNewFile}
      onOpenFile={handleOpenFile}
      onPickAndOpenFile={handlePickAndOpenFile}
      onLoadLocal={(id) => navigate(`/project/${id}`)}
      onLoadCloud={(id) => navigate(`/project/${id}`)}
      onDeleteCloud={handleDeleteCloud}
      isFileSystemApiSupported={isFileSystemApiSupported}
    />
  ) : (
    <LandingPage
      isSupabaseConfigured={isSupabaseConfigured}
      isCloudAvailable={isCloudAvailable}
      isCloudAvailabilityChecked={isCloudAvailabilityChecked}
      theme={theme}
      onThemeChange={setTheme}
      onAuth={(email) => { setInviteEmail(typeof email === 'string' ? email : null); setShowAuthModal(true); }}
      onNewLocal={handleNewLocal}
      onNewFile={handleNewFile}
      onOpenFile={handleOpenFile}
      onPickAndOpenFile={handlePickAndOpenFile}
      isFileSystemApiSupported={isFileSystemApiSupported}
    />
  );

  return (
    <RemindersProvider auth={auth} isCloudAvailable={isCloudAvailable} isCloudAvailabilityChecked={isCloudAvailabilityChecked}>
      <Routes>
        <Route path="/" element={homePage} />
        <Route
          path="/tasks"
          element={<MyTasksPage user={user} sbProject={sbProject} isSupabaseConfigured={isSupabaseConfigured} isCloudAvailable={isCloudAvailable} isReady={!auth.loading && (!user || isCloudAvailabilityChecked)} isConverting={conversions.isRunning} />}
        />
        <Route
          path="/project/:projectId"
          element={<App
            // A retry remounts the whole page: some hooks bind to DOM nodes on mount only,
            // and the load error view replaces those nodes.
            key={`${projectPage.current.instance}-${projectLoadAttempt}`}
            onRetryLoad={() => setProjectLoadAttempt(n => n + 1)}
            onConvertedAway={handleConvertedAway}
            conversions={conversions}
            auth={auth} sbProject={sbProject} theme={theme} onThemeChange={setTheme} isCloudAvailable={isCloudAvailable} isCloudAvailabilityChecked={isCloudAvailabilityChecked} />}
        />
        {isAuthenticated && (
          <Route
            path="/settings"
            element={
              <SettingsPage
                user={user}
                profile={profile}
                theme={theme}
                onThemeChange={setTheme}

                onUpdateProfile={updateProfile}
                onUploadAvatar={uploadAvatar}
                onRemoveAvatar={removeAvatar}
                onUpdatePassword={updatePassword}
                onUpdateEmail={updateEmail}
                onDeleteAccount={deleteAccount}
                onGetMfaFactors={getMfaFactors}
                onEnrollMfa={enrollMfa}
                onVerifyMfa={verifyMfa}
                onUnenrollMfa={unenrollMfa}
                onVerifyPassword={verifyPassword}
                onSignOut={signOut}
              />
            }
          />
        )}
      </Routes>

      {convertNotices.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-md z-[100] flex flex-col gap-2">
          {convertNotices.map(({ id, success, title }) => (
            <ConvertNotice key={id} success={success} title={title} onDismiss={() => setConvertNotices(prev => prev.filter(n => n.id !== id))} />
          ))}
        </div>
      )}

      <AuthModal
        show={showAuthModal}
        onClose={() => { setShowAuthModal(false); setInviteEmail(null); }}
        initialEmail={inviteEmail}
        user={user}
        profile={profile}
        mfaRequired={mfaRequired}
        passwordRecovery={passwordRecovery}
        onCheckEmail={checkEmailExists}
        onSignIn={signInWithPassword}
        onSignUp={signUp}
        onSignOut={signOut}
        onResetPassword={resetPasswordForEmail}
        onUpdatePassword={updatePassword}
        onUpdateProfile={updateProfile}
        onGetMfaFactors={getMfaFactors}
        onVerifyMfa={verifyMfa}
        onRetryMfaCheck={mfaCheckFailed ? retryMfaCheck : undefined}
      />
    </RemindersProvider>
  );
};

export default AppRouter;
