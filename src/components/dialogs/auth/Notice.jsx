import { Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// An answer that only has to be read
const Notice = ({ title, text, onClose, closeLabel }) => {
  const { t } = useTranslation();

  return (
    <div className="text-center space-y-3 py-4">
      <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-800/30 flex items-center justify-center mx-auto">
        <Mail size={24} className="text-emerald-600 dark:text-emerald-400" />
      </div>
      {title && <div className="font-semibold text-slate-700 dark:text-slate-200">{title}</div>}
      <div className="text-sm text-slate-500 dark:text-slate-400">{text}</div>
      <button onClick={onClose} className="text-sm text-blue-500 hover:text-blue-700 font-medium">
        {closeLabel ?? t('auth.close')}
      </button>
    </div>
  );
};

export default Notice;
