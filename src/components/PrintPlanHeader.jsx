import { useTranslation } from 'react-i18next';
import { periodColumns, weekColumns } from '../utils/printTimeline';

// Months and calendar weeks. A thead is repeated on every printed page.
const PrintPlanHeader = ({ range, today, locale }) => {
  const { t } = useTranslation();

  const periodLabel = ({ date, unit, label }) => {
    if (label === 'none') return '';
    if (unit === 'year') return date.getFullYear();
    return date.toLocaleDateString(locale, label === 'long' ? { month: 'short', year: 'numeric' } : { month: 'short' });
  };

  return (
    <thead>
      <tr className="border-b border-slate-400">
        <th className="text-left align-bottom text-[10px] font-bold uppercase text-slate-500 px-2 pb-0.5">{t('calendar.calendarWeek')}</th>
        <th className="relative p-0 font-bold">
          <div className="flex border-b border-slate-200">
            {periodColumns(range).map(column => (
              <div key={column.key} className="basis-0 min-w-0 overflow-hidden whitespace-nowrap border-l border-slate-300 py-0.5 text-center text-[10px] text-slate-700" style={{ flexGrow: column.span }}>
                {periodLabel(column)}
              </div>
            ))}
          </div>
          <div className="flex">
            {weekColumns(range).map(column => (
              <div key={column.index} className="basis-0 min-w-0 overflow-hidden whitespace-nowrap border-l border-slate-200 pt-0.5 pb-1.5 text-center text-[9px] text-slate-500" style={{ flexGrow: column.span }}>
                {column.labelled ? column.number : ''}
              </div>
            ))}
          </div>
          {today !== null && <div className="absolute bottom-0 h-1.5 w-0.5 -translate-x-1/2 bg-red-500" style={{ left: `${today}%` }} />}
        </th>
      </tr>
    </thead>
  );
};

export default PrintPlanHeader;
