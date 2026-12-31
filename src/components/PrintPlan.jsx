import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import PrintPlanGroup from './PrintPlanGroup';
import PrintPlanHeader from './PrintPlanHeader';
import PrintPlanRow from './PrintPlanRow';
import { dateLocale } from '../utils/dateUtils';
import { exportSections } from '../utils/exportSections';
import { timelineRange, todayPosition, weekColumns } from '../utils/printTimeline';

/**
 * The whole Project as a timeline, for the print dialog of the browser. Mounted
 * only while it is printed, hidden on screen. Always in light colors.
 */
const PrintPlan = ({ title, tasks, teams, onDone }) => {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    window.addEventListener('afterprint', onDone);
    // Deferred, so that the double effect run of StrictMode does not print twice
    const timer = setTimeout(() => window.print());
    return () => {
      clearTimeout(timer);
      window.removeEventListener('afterprint', onDone);
    };
  }, [onDone]);

  const locale = dateLocale(i18n.language);
  const formatDate = (date) => date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const range = timelineRange(tasks);
  const today = todayPosition(range, new Date());
  // Grid lines between the labelled week groups
  const lines = weekColumns(range).slice(1).map(column => (column.index / range.weeks) * 100);

  return createPortal(
    <div data-print-plan className="hidden print:block bg-white text-slate-900 [print-color-adjust:exact]">
      <div className="flex justify-between items-end gap-4 mb-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold break-words">{title}</h1>
          <p className="text-xs text-slate-600">{formatDate(range.start)} – {formatDate(range.end)}</p>
        </div>
        <div className="shrink-0 text-right text-[10px] text-slate-500">
          <p>{t('export.printedOn', { date: formatDate(new Date()) })}</p>
          {today !== null && (
            <p className="flex items-center justify-end gap-1"><span className="inline-block w-0.5 h-3 bg-red-500" />{t('calendar.today')}</p>
          )}
        </div>
      </div>

      <table className="w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-56" />
          <col />
        </colgroup>
        <PrintPlanHeader range={range} today={today} locale={locale} />
        {exportSections(tasks, teams).map(({ team, groups }) => {
          const color = team?.color || 'slate';
          return groups.map(({ lane, tasks: groupTasks }, groupIndex) => {
            const laneName = lane?.name ?? (team?.lanes?.length && team.viewMode === 'swimlane' ? t('lanes.staging') : null);
            const [first, ...rest] = groupTasks.map(task => (
              <PrintPlanRow key={task.id} task={task} range={range} lines={lines} today={today} formatDate={formatDate} />
            ));
            return (
              // A heading stays on the page of its first Task
              <PrintPlanGroup key={lane?.id ?? team?.id ?? 'unassigned'} first={first} rest={rest}>
                {groupIndex === 0 && (
                  <tr>
                    <th colSpan={2} className={`text-left text-xs font-bold px-2 py-1 bg-${color}-100 text-${color}-900 border-b border-${color}-200`}>
                      {team ? team.name : t('teams.unassigned')}
                    </th>
                  </tr>
                )}
                {laneName && (
                  <tr>
                    <th colSpan={2} className="text-left text-[10px] font-bold italic text-slate-500 px-4 pt-1 border-b border-slate-200">{laneName}</th>
                  </tr>
                )}
              </PrintPlanGroup>
            );
          });
        })}
      </table>
    </div>,
    document.body,
  );
};

export default PrintPlan;
