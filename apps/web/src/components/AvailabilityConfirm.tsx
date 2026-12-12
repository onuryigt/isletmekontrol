import { ConfirmDialog } from './common';

/**
 * Kişi bu saatlerde uygun olmadığını bildirmiş (sunucu `code: 'AVAILABILITY'`
 * ile 409 döndü). Yönetici onaylarsa istek `allowUnavailable: true` ile yinelenir.
 */
export function AvailabilityConfirmDialog(props: { message: string | null; busy?: boolean; error?: unknown; onConfirm(): void; onClose(): void }) {
  return (
    <ConfirmDialog
      open={!!props.message}
      title="Kişi bu saatlerde uygun değil"
      text={`${props.message ?? ''} Yine de atamak istiyor musunuz?`}
      confirmLabel="Yine de ata"
      busy={props.busy}
      error={props.error}
      onConfirm={props.onConfirm}
      onClose={props.onClose}
    />
  );
}
