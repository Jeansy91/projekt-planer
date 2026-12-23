const TaskGroupSection = ({ title, subtitle, isWarning, children }) => (
  <section data-testid="task-group" className="space-y-2">
    <div className="flex flex-wrap items-baseline gap-x-3 px-1">
      <h2 className={`text-base font-bold ${isWarning ? 'text-red-700 dark:text-red-400' : 'text-slate-800 dark:text-slate-200'}`}>{title}</h2>
      {subtitle && <span className="text-sm text-slate-600 dark:text-slate-400">{subtitle}</span>}
    </div>
    <ul className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden divide-y divide-slate-200 dark:divide-slate-700">
      {children}
    </ul>
  </section>
);

export default TaskGroupSection;
