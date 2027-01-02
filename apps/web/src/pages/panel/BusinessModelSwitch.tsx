import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useState } from 'react';

import type { BusinessModel } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { businessModelOf } from '../../lib/businessModel';
import { isOwner } from '../../lib/permissions';
import { useAccountMutation, useBranches } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { t, tx } from '../../i18n';

type CustomerModel = Extract<BusinessModel, 'SINGLE' | 'MULTI_BRANCH'>;

/** Onay penceresinde neyin değişeceği. */
const CHANGES: Record<CustomerModel, { title: string; lines: string[]; confirm: string }> = {
  MULTI_BRANCH: {
    title: tx('Çok şubeli yapıya geçilsin mi?'),
    lines: [
      tx('Menüde "İşletmeler" ve "Şubeler" ayrı ayrı görünür; yeni şube ekleyebilirsiniz.'),
      tx('Modüller sayfasında şubeye özel ayarlar açılır.'),
      tx('Verileriniz, modülleriniz ve aboneliğiniz değişmez. Şube başına ücret yalnız şube eklediğinizde artar.'),
      tx('Tek şubeniz kaldığında tek işletmeye geri dönebilirsiniz.'),
    ],
    confirm: tx('Çok şubeliye geç'),
  },
  SINGLE: {
    title: tx('Tek işletmeye dönülsün mü?'),
    lines: [
      tx('Menü sadeleşir: işletme ve şube bilgileri tek bir "İşletme bilgileri" girişinde toplanır.'),
      tx('Şubeye özel modül ayarları gizlenir; modüller hesap genelinde yönetilir.'),
      tx('Verileriniz, modülleriniz ve aboneliğiniz değişmez.'),
    ],
    confirm: tx('Tek işletmeye dön'),
  },
};

/** Tür değişikliği onayı. Şube ekleme akışı da aynı pencereyi kullanır. */
export function BusinessModelDialog({ to, busy, error, onConfirm, onClose }: {
  to: CustomerModel; busy?: boolean; error?: unknown; onConfirm(): void; onClose(): void;
}) {
  const text = CHANGES[to];
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="business-model-title">
      <DialogTitle id="business-model-title">{t(text.title)}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} />
        <Typography component="ul" variant="body2" sx={{ pl: 2, m: 0, '& li': { mb: 0.75 } }}>
          {text.lines.map((l) => <li key={l}>{t(l)}</li>)}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={onConfirm} disabled={busy}>{t(text.confirm)}</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Hesap sahibinin tür geçişi: tek işletme → çok şubeli, ve tek etkin şube
 * kaldıysa geri dönüş. Franchise'ı yalnız destek ekibi değiştirir.
 */
export function BusinessModelSwitch() {
  const { data: access } = useAccess();
  const { view } = useSession();
  const model = businessModelOf(access);
  const branches = useBranches(model === 'MULTI_BRANCH');
  const [target, setTarget] = useState<CustomerModel | null>(null);
  const save = useAccountMutation(
    (api, businessModel: CustomerModel) => api.put('/account/business-model', { businessModel, expected: model }),
    ['access', 'branches'],
  );
  if (!access?.account.businessModel || !isOwner(access) || view) return null;
  if (model === 'FRANCHISE') {
    return <Alert severity="info" variant="outlined" sx={{ py: 0 }}>{t('Hesabınız franchise yapısında; değişiklik için destek ekibine yazın.')}</Alert>;
  }
  const next: CustomerModel | null = model === 'SINGLE' ? 'MULTI_BRANCH' : branches.data?.length === 1 ? 'SINGLE' : null;
  if (!next) return null;
  return (
    <>
      <Button variant={next === 'MULTI_BRANCH' ? 'outlined' : 'text'} onClick={() => setTarget(next)}>
        {next === 'MULTI_BRANCH' ? t('Birden fazla şubem var') : t('Tek işletmeye dön')}
      </Button>
      {target && (
        <BusinessModelDialog
          to={target}
          busy={save.isPending}
          error={save.error}
          onClose={() => { setTarget(null); save.reset(); }}
          onConfirm={() => save.mutate(target, { onSuccess: () => setTarget(null) })}
        />
      )}
    </>
  );
}
