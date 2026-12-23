import { Check, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Completion switch for tasks without todos. */
const DoneToggle = ({ done, onToggle, canEdit }) => {
  const { t } = useTranslation();
  const Icon = done ? RotateCcw : Check;
  return (
    <button
      type="button"
      data-testid="task-done-toggle"
      aria-pressed={done}
      onClick={onToggle}
      disabled={!canEdit}
      className="w-full py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 bg-blue-600 text-white hover:bg-blue-700 aria-pressed:bg-emerald-700 aria-pressed:hover:bg-emerald-800 disabled:opacity-60 disabled:cursor-default transition-colors"
    >
      <Icon size={14} aria-hidden="true" /> {done ? t('todos.reopen') : t('todos.markDone')}
    </button>
  );
};

export default DoneToggle;
