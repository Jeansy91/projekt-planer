import { useRef, useState } from 'react';

// Projects that are being uploaded. An upload runs on after its page is left,
// so the owner of this state has to outlive the project page.
export const useConversions = () => {
  const running = useRef(new Set());
  const [, setVersion] = useState(0);
  const changed = () => setVersion(v => v + 1);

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
