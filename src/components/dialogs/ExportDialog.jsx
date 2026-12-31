import { X, Download, FileText, FileSpreadsheet, DatabaseBackup } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ModalShell from './ModalShell';

const ExportDialog = ({ show, onClose, hasTasks, onPdf, onCsv, onJson }) => {
  const { t } = useTranslation();
  if (!show) return null;

  // Tailwind needs the complete class names
  const options = [
    { key: 'pdf', Icon: FileText, onClick: onPdf, disabled: !hasTasks, iconClass: 'text-rose-500', hoverClass: 'hover:bg-rose-50 dark:hover:bg-rose-900/30 hover:border-rose-200' },
    { key: 'csv', Icon: FileSpreadsheet, onClick: onCsv, disabled: !hasTasks, iconClass: 'text-green-500', hoverClass: 'hover:bg-green-50 dark:hover:bg-green-900/30 hover:border-green-200' },
    { key: 'json', Icon: DatabaseBackup, onClick: onJson, disabled: false, iconClass: 'text-blue-500', hoverClass: 'hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-200' },
  ];

  return (
    <ModalShell layer="dialog" role="dialog" aria-modal="true" data-testid="export-dialog" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-700/50 bg-blue-50/60 dark:bg-blue-900/30">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-800/30 flex items-center justify-center shrink-0">
                <Download size={18} className="text-blue-600 dark:text-blue-400" />
              </div>
              <h3 className="font-bold text-base text-slate-800 dark:text-slate-200">{t('export.title')}</h3>
            </div>
            {/* Focused on open, so that Escape reaches the dialog */}
            <button autoFocus onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300" aria-label={t('a11y.close')}><X size={16} aria-hidden="true" /></button>
          </div>
        </div>
        <div className="p-6 space-y-4">
          {options.map(({ key, Icon, onClick, disabled, iconClass, hoverClass }) => (
            <button
              key={key}
              data-testid={`export-${key}`}
              onClick={onClick}
              disabled={disabled}
              className={`w-full flex items-center gap-3 p-4 border dark:border-slate-700 rounded-xl disabled:cursor-not-allowed disabled:opacity-50 transition-all text-left ${disabled ? '' : hoverClass}`}
            >
              <Icon className={`shrink-0 ${iconClass}`} />
              <div>
                <div className="font-bold text-sm dark:text-slate-200">{t(`export.${key}`)}</div>
                <div className="text-xs text-slate-400 dark:text-slate-500">{t(`export.${key}Desc`)}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </ModalShell>
  );
};

export default ExportDialog;
