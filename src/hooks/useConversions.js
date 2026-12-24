import { useEffect, useRef, useState } from 'react';

// Projects that are being uploaded. An upload runs on after its page is left,
// so the owner of this state has to outlive the project page.
export const useConversions = () => {
  const running = useRef(new Set());
  const [, setVersion] = useState(0);
  const changed = () => setVersion(v => v + 1);

  // Leaving the page would abort an upload and could leave half a project behind
  const isBusy = running.current.size > 0;
  useEffect(() => {
    if (!isBusy) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = ''; // still needed by older browsers
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isBusy]);

  return {
    isRunning: (projectId) => running.current.has(projectId),
    // Returns false if this project is already being uploaded
    start: (projectId) => {
      if (running.current.has(projectId)) return false;
      running.current.add(projectId);
      changed();
      return true;
    },
    end: (projectId) => {
      running.current.delete(projectId);
      changed();
    },
  };
};
