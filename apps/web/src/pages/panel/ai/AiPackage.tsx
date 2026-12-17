import { Button, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';

import { AI_PATH, fmtCredits, useAiOverview } from '../../../lib/ai';
import { fmtMoney } from '../../../lib/format';
import { moduleOn } from '../../../lib/modules';
import { can, isOwner } from '../../../lib/permissions';
import { useModules } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { BILLING_PATH, moduleStatus } from '../ModulesPage';

export function AiPackage({ usage = false }: { usage?: boolean }) {
  const { data: access } = useAccess();
  const { data: overview } = useAiOverview();
  const owner = isOwner(access);
  const modules = useModules(owner && can(access, 'ACCOUNT_MANAGE'));
  const plan = owner ? modules.data?.find(m => m.key === 'AI') : undefined;
  const setup = can(access, 'POS_MANAGE') && moduleOn(access, 'POS');
  if (!overview) return null;

  return (
    <Stack spacing={1.5} sx={{ mb: usage ? 0 : 2 }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" spacing={1.5} useFlexGap>
        <Typography variant="body2">
          {plan && <strong>{moduleStatus(plan).label} · </strong>}
          Aylık {fmtCredits(overview.monthlyCredits)} tüm şubeler arasında paylaşılır.
          {overview.me.limit !== null && <> Kişisel kullanımınız {overview.me.used} / {overview.me.limit} kredi.</>}
        </Typography>
        {!usage && can(access, 'AI_MANAGE') &&
          <Button component={Link} to={AI_PATH + '?sekme=kredi'}>Kullanımı incele</Button>}
        {plan && (usage || plan.basis === 'TRIAL') && <>
          {typeof plan.monthlyPerBranchKurus === 'number' && <Typography variant="body2" color="text.secondary">
            Şube başına aylık liste fiyatı {fmtMoney(plan.monthlyPerBranchKurus)} + KDV
          </Typography>}
          <Button component={Link} to={plan.basis === 'TRIAL' ? BILLING_PATH + '?modul=AI' : BILLING_PATH}>Aboneliği incele</Button>
        </>}
      </Stack>
      {setup && <Stack component="section" aria-label="Menü ve şube kurulumu" direction={{ xs: 'column', md: 'row' }}
        spacing={1.5} alignItems={{ md: 'center' }} sx={{ borderLeft: 3, borderColor: 'primary.main', pl: 2 }}>
        <Typography variant="body2" sx={{ flex: 1 }}>
          {usage ? 'Kurulum rehberi Asistan, menü ve fotoğraf işlemleri Belge okuma başlığına dahildir. Ayrıntı sütunundan işlemi kontrol edin.'
            : 'Menü fotoğrafından ürün ve fiyat taslağı çıkarın, ürün fotoğraflarını düzenleyin. Kurulum asistanı aynı krediyi kullanır. Şubenizi seçince işlem maliyetini görebilirsiniz.'}
        </Typography>
        <Button component={Link} variant="outlined" to="/panel/satis-ekrani/katalog?kurulum=1">Menü ve fotoğraflar</Button>
        <Button component={Link} to="/panel/satis-ekrani/kurulum">Şube kurulumu</Button>
      </Stack>}
    </Stack>
  );
}
