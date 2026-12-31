import { useId } from 'react';

const ReminderSwitch = ({ label, description, checked, disabled = false, onChange, children }) => {
  const id = useId();

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <p id={`${id}-label`} className="text-sm font-semibold text-slate-700 dark:text-slate-300">{label}</p>
        <p id={`${id}-description`} className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
        {children}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-description`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="group shrink-0 w-10 h-6 p-0.5 rounded-full bg-slate-300 dark:bg-slate-600 aria-checked:bg-blue-600 dark:aria-checked:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <span className="block w-5 h-5 rounded-full bg-white shadow transition-transform group-aria-checked:translate-x-4" />
      </button>
    </div>
  );
};

export default ReminderSwitch;
