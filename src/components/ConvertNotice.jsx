import { CircleCheck, TriangleAlert, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// Outcome of a conversion whose project was left before the upload ended
const ConvertNotice = ({ success, onDismiss }) => {
  const { t } = useTranslation();
  const Icon = success ? CircleCheck : TriangleAlert;

  return (
    <div
      role={success ? 'status' : 'alert'}
      className={`fixed bottom-4 left-4 right-4 sm:left-auto sm:max-w-md z-[100] flex items-center gap-2 px-4 py-2 rounded-lg border shadow-xl text-sm ${success
        ? 'bg-green-50 dark:bg-green-950 border-green-200 dark:border-green-800 text-green-700 dark:text-green-300'
        : 'bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'}`}
    >
      <Icon size={16} className="shrink-0" aria-hidden="true" />
      <span>{t(success ? 'cloud.convertDone' : 'cloud.convertFailed')}</span>
      <button onClick={onDismiss} aria-label={t('a11y.close')} className="ml-auto shrink-0 rounded p-1 hover:bg-black/5 dark:hover:bg-white/10">
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
};

export default ConvertNotice;
