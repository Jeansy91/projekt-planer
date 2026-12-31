import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { taskBarStyle } from '../utils/constants';
import { parseDateKey } from '../utils/dateUtils';
import { barEndDate, isTaskDone, progress } from '../utils/todoUtils';
import { barGeometry, TIMELINE_PX } from '../utils/printTimeline';

// Title, dates and progress on the left stay legible however short the bar is
const PrintPlanRow = ({ task, range, lines, today, formatDate }) => {
  const { t } = useTranslation();
  const { left, width } = barGeometry(task, range);
  const { done, total, percent } = progress(task.todos);
  const finished = isTaskDone(task);

  return (
    <tr className="break-inside-avoid border-b border-slate-200">
      <td className="px-2 py-1 align-middle">
        <div className={`text-[11px] font-bold leading-tight break-words ${finished ? 'line-through' : ''}`}>{task.title}</div>
        <div className="flex items-center gap-1 text-[9px] text-slate-500 leading-tight">
          <span>{formatDate(new Date(task.startDate))} – {formatDate(parseDateKey(barEndDate(task)))}</span>
          {total > 0 && <span className="font-bold">· {done}/{total}</span>}
          {finished && <Check size={10} strokeWidth={3} className="text-slate-700" aria-label={t('todos.status.done')} />}
        </div>
      </td>
      <td className="relative p-0">
        {lines.map(line => <div key={line} className="absolute inset-y-0 border-l border-slate-200" style={{ left: `${line}%` }} />)}
        <div className="absolute top-1/2 -translate-y-1/2 h-4 px-px" style={{ left: `${left}%`, width: `${width}%` }}>
          <div className="relative h-full overflow-hidden rounded bg-[var(--task-bar-bg)]" style={taskBarStyle(task.color)}>
            {/* Fades the part that is still open, as on screen */}
            {total > 0 && <div className="absolute inset-y-0 right-0 bg-white/60" style={{ width: `${100 - percent}%` }} />}
            {finished && (width / 100) * TIMELINE_PX >= 16 && <Check size={12} strokeWidth={3} className="relative m-0.5 text-slate-900" aria-hidden="true" />}
          </div>
        </div>
        {today !== null && <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-red-500" style={{ left: `${today}%` }} />}
      </td>
    </tr>
  );
};

export default PrintPlanRow;
