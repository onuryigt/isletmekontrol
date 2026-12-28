/** Kurulumda bir kez sorulur: yapay zekâ yeni hesapta kendiliğinden açılmaz. */
import { Alert, Button, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { AccountModule } from '../../api/types';
import { errorText } from '../../components/common';
import { t } from '../../i18n';
import { fmtMoney } from '../../lib/format';
import { useModules } from '../../lib/queries';
import { useSession } from '../../lib/session';

export function AiChoice() {
  const { api } = useSession();
  const qc = useQueryClient();
  const modules = useModules();
  const [declined, setDeclined] = useState(false);
  const turnOn = useMutation({
    mutationFn: () => api.put<AccountModule[]>('/modules/AI', { enabled: true }),
    // İzinler, menü ve bu adımdaki yapay zekâ önerisi birlikte yenilenir.
    onSuccess: () => qc.invalidateQueries(),
  });
  if (turnOn.isSuccess) return <Alert severity="success" sx={{ mb: 2 }}>{t('Yapay zekâ açıldı.')}</Alert>;
  if (declined) return <Alert severity="info" sx={{ mb: 2 }}>{t('Yapay zekâ kapalı kaldı. İsterseniz Modüller sayfasından açarsınız.')}</Alert>;
  const ai = modules.data?.find((m) => m.key === 'AI');
  // Kaydı olan modülde sahip kararını vermiştir.
  if (!ai || ai.enabled || ai.updatedAt || !ai.available || ai.open === false) return null;
  const price = typeof ai.monthlyPerBranchKurus === 'number' ? fmtMoney(ai.monthlyPerBranchKurus) : null;
  return (
    <Alert severity="info" variant="outlined" icon={false} sx={{ mb: 2 }}>
      <Typography variant="subtitle2" component="h3">{t('Yapay zekâ kullanmak ister misiniz?')}</Typography>
      <Typography variant="body2" sx={{ mb: 1 }}>
        {t('Menü fotoğrafından ürün taslağı çıkarır, satış ve stok sorularınızı yanıtlar.')}{' '}
        {price && (ai.basis === 'TRIAL'
          ? t('Deneme süresince ücretsizdir. Abone olurken tutarsanız şube başına aylık {tutar} + KDV.', { tutar: price })
          : t('Şube başına aylık {tutar} + KDV', { tutar: price }))}
      </Typography>
      {turnOn.isError && <Alert severity="error" sx={{ mb: 1 }}>{errorText(turnOn.error)}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <Button variant="outlined" disabled={turnOn.isPending} onClick={() => turnOn.mutate()}>{t('Yapay zekâyı aç')}</Button>
        <Button disabled={turnOn.isPending} onClick={() => setDeclined(true)}>{t('Şimdilik istemiyorum')}</Button>
      </Stack>
    </Alert>
  );
}
