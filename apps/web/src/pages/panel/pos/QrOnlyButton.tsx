import { Button } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog } from '../../../components/common';
import { t } from '../../../i18n';
import { POS_PIN_STATUS_INVALIDATE } from '../../../lib/posD1b';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';

export function QrOnlyButton({ membershipId, name, enabled }: {
  membershipId: string; name: string; enabled?: boolean | null;
}) {
  const { data: access } = useAccess();
  const [choice, setChoice] = useState<boolean>();
  const save = useAccountMutation((api, next: boolean) =>
    api.put(`/pos/staff/${membershipId}/qr-only`, { enabled: next }), [...POS_PIN_STATUS_INVALIDATE, 'pos-my-pin']);
  if (typeof enabled !== 'boolean' || !access || (membershipId === access.membershipId && !access.role.isOwner)) return null;
  const label = enabled ? t('PIN kullanımına izin ver') : t('Yalnız QR ile giriş');
  return <>
    <Button size="small" sx={{ minHeight: 44 }} disabled={save.isPending} aria-label={label + ' · ' + name}
      onClick={() => { save.reset(); setChoice(!enabled); }}>{label}</Button>
    <ConfirmDialog open={choice === !enabled} title={name + ' · ' + label} confirmLabel={label}
      text={enabled ? t('Eski PIN geri gelmez. PIN ile giriş için yeni bir PIN belirleyin.')
        : t('Mevcut PIN silinir. Giriş ve onay için telefon gerekir. Çevrimdışı kasalarda değişiklik personel listesi yenilenince uygulanır. İnternet kesilirse bu kişi giriş yapamaz. Şubede PIN ile girebilen en az bir kişi bırakın.')}
      danger={!enabled} busy={save.isPending} error={save.error} onClose={() => setChoice(undefined)}
      onConfirm={() => { if (choice === !enabled) save.mutate(choice, { onSuccess: () => setChoice(undefined) }); }} />
  </>;
}
