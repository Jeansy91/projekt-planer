import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const SaveErrorBanner = ({ storageType, message }) => {
  const { t } = useTranslation();

  return (
    <div role="alert" data-testid="save-error" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300">
      <TriangleAlert size={16} className="shrink-0" aria-hidden="true" />
      <span>{message ?? `${t('saveError.message')}${storageType === 'local' ? ` ${t('saveError.localHint')}` : ''}`}</span>
    </div>
  );
};

export default SaveErrorBanner;
