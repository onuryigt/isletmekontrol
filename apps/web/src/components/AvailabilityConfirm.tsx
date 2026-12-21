import { ConfirmDialog } from './common';
import { t } from '../i18n';

/**
 * Kişi bu saatlerde uygun olmadığını bildirmiş (sunucu `code: 'AVAILABILITY'`
 * ile 409 döndü). Yönetici onaylarsa istek `allowUnavailable: true` ile yinelenir.
 */
export function AvailabilityConfirmDialog(props: { message: string | null; busy?: boolean; error?: unknown; onConfirm(): void; onClose(): void }) {
  return (
    <ConfirmDialog
      open={!!props.message}
      title={t('Kişi bu saatlerde uygun değil')}
      text={t('{v} Yine de atamak istiyor musunuz?', { v: props.message ?? '' })}
      confirmLabel={t('Yine de ata')}
      busy={props.busy}
      error={props.error}
      onConfirm={props.onConfirm}
      onClose={props.onClose}
    />
  );
}
