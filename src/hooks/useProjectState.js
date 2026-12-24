import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

// Tasks, teams and title as state whose latest value is known right away: the
// setters apply an update before React renders, so whoever reads `live.current`
// next builds on it. `live.onChange(before, after)` hears of every change.
export const useLiveProject = (initial) => {
  const [tasks, renderTasks] = useState(initial.tasks);
  const [teams, renderTeams] = useState(initial.teams);
  const [projectTitle, renderTitle] = useState(initial.title);
  const [store] = useState(() => {
    const live = { current: { tasks, teams, title: projectTitle }, onChange: null };
    const setter = (key, render) => (next) => {
      const before = live.current;
      const value = typeof next === 'function' ? next(before[key]) : next;
      if (Object.is(value, before[key])) return;
      live.current = { ...before, [key]: value };
      render(value);
      live.onChange?.(before, live.current);
    };
    return {
      live,
      setTasks: setter('tasks', renderTasks),
      setTeams: setter('teams', renderTeams),
      setProjectTitle: setter('title', renderTitle),
    };
  });
  return { tasks, teams, projectTitle, ...store };
};

// Owns the Project shape per ADR-0002: id, title, teams, tasks. View settings
// (viewStartDate, weeksShown, density, unassignedCollapsed) are per-user and
// live in useProjectView / useUserDensity.
//
// Individual setters are exposed for action hooks (per ADR-0003). The
// `replaceProject(project)` seam exists for bulk loads (newProject, openProject,
// importFromJson) so the Project shape is set in one call rather than
// scattered across several setter invocations.
export const useProjectState = () => {
  const { t } = useTranslation();
  const [projectId, setProjectId] = useState(() => crypto.randomUUID());
  const {
    tasks, setTasks, teams, setTeams, projectTitle, setProjectTitle, live,
  } = useLiveProject({ tasks: [], teams: [], title: () => t('project.defaultTitle') });

  const replaceProject = useCallback((project) => {
    setProjectId(project.id);
    setProjectTitle(project.title);
    setTeams(project.teams);
    setTasks(project.tasks);
  }, [setProjectTitle, setTeams, setTasks]);

  return {
    live,
    projectId, setProjectId,
    projectTitle, setProjectTitle,
    tasks, setTasks,
    teams, setTeams,
    replaceProject,
  };
};
