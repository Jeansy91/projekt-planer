import { useState } from 'react';

const LS_KEY = 'planner_my_tasks_grouping';

export const useStoredGrouping = () => {
  const [grouping, setGrouping] = useState(() => (localStorage.getItem(LS_KEY) === 'project' ? 'project' : 'due'));
  const choose = (next) => {
    localStorage.setItem(LS_KEY, next);
    setGrouping(next);
  };
  return [grouping, choose];
};
