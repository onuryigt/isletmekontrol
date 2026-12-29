import { Alert, Box, Button, Divider, LinearProgress, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { openingOrigin, type OpeningOrigin } from './OpeningReturn';
import type { MyAccess, OnboardingState } from '../../api/types';
import { t } from '../../i18n';
import { AI_PATH } from '../../lib/ai';
import { moduleOn } from '../../lib/modules';
import { can, isOwner } from '../../lib/permissions';
import { POS_PATHS } from '../../lib/posPanel';
import { useSession } from '../../lib/session';
import { OpeningServices } from './OpeningServices';

type Check = {
  key: string;
  title: string;
  detail: string;
  required: boolean;
  marketPaused?: boolean;
  status: 'configured' | 'missing' | 'blocked' | 'optional';
};

type Readiness = {
  branchId: string;
  businessId: string;
  checkedAt: string;
  readyForLive: false;
  readyForTrial: boolean;
  checks: Check[];
};

const requiredSteps = ['business', 'catalog', 'staff', 'terminals', 'payments'];
const targets: Record<string, string> = { business: 'isletme', catalog: 'menu', staff: 'ekip', terminals: 'ekip', payments: 'cihazlar' };

// Keep the same boundary as the POS setup center. A partial or old response
// must never advance a user to a rehearsal, even when it says "ready".
export function openingPlan(data: Readiness | undefined, branchId: string, businessId: string) {
  if (!data || data.branchId !== branchId || data.businessId !== businessId || data.readyForLive !== false ||
      typeof data.readyForTrial !== 'boolean' || !Number.isFinite(Date.parse(data.checkedAt)) || !Array.isArray(data.checks)) return null;
  const checks = new Map<string, Check>();
  for (const check of data.checks) {
    if (!check || typeof check.key !== 'string' || !check.key.trim() || checks.has(check.key) ||
        typeof check.title !== 'string' || typeof check.detail !== 'string' || typeof check.required !== 'boolean' ||
        !['configured', 'missing', 'blocked', 'optional'].includes(check.status)) return null;
    checks.set(check.key, check);
  }
  if (requiredSteps.some(key => !checks.get(key)?.required)) return null;
  const required = data.checks.filter(check => check.required);
  const pending = required.filter(check => check.status !== 'configured');
  if (data.readyForTrial !== (pending.length === 0)) return null;
  return {
    done: required.length - pending.length,
    total: required.length,
    next: pending[0],
    menuAi: checks.get('ai')?.status === 'configured',
  };
}

// Onboarding edits the first business and invites people to its first branch.
// Never substitute a different branch saved by another panel screen.
function BranchGuide({ branchId, businessId, label, withAi, origin }: {
  origin: OpeningOrigin;
  branchId: string; businessId: string; label: string; withAi: boolean;
}) {
  const { api, accountId, user } = useSession();
  const query = useQuery({
    queryKey: ['pos-readiness', accountId, branchId, user?.id, false],
    queryFn: () => api.get<Readiness>('/pos/onboarding/' + encodeURIComponent(branchId) + '/readiness'),
    staleTime: 0, retry: false, refetchOnWindowFocus: true,
  });
  const plan = openingPlan(query.data, branchId, businessId);
  const refresh = <Button sx={{ minHeight: 44 }} disabled={query.isFetching} onClick={() => void query.refetch()}>
    {t('Yeniden kontrol et')}
  </Button>;
  if (query.isFetching || query.isPending) return <LinearProgress aria-label={t('Şube ayarları kontrol ediliyor')} />;
  if (query.isError || !plan) return <Box>
    <Alert severity="warning">{t('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}</Alert>
    {refresh}
  </Box>;

  const { done, total, next } = plan;
  const menu = POS_PATHS.catalog + '?' + new URLSearchParams({ isletme: businessId, sube: branchId, kurulum: '1' });
  const setup = POS_PATHS.setup + '?' + new URLSearchParams({
    sube: branchId, adim: next ? (Object.hasOwn(targets, next.key) ? targets[next.key] : 'isletme') : 'prova',
  });
  const importMenu = next?.key === 'catalog' && next.status === 'missing';
  const menuTitle = withAi && plan.menuAi ? t('Menü asistanı') : t('Ürünleri elle gir');

  return <Stack spacing={1.25}>
    <Box>
      <Typography variant="subtitle1" fontWeight={650}>{label}</Typography>
      <Typography variant="body2" color="text.secondary" aria-live="polite">
        {next ? t('Temel kasa ayarları') : t('Temel kasa ayarları tamam')} · {t('{bitti}/{toplam} adım', { bitti: done, toplam: total })}
      </Typography>
    </Box>
    <LinearProgress variant="determinate" value={100 * done / total} aria-label={t('Temel kasa ayarları')} />
    <Box>
      <Typography fontWeight={600}>{next?.title ?? t('Kasa provası')}</Typography>
      <Typography variant="body2" color="text.secondary">
        {importMenu && withAi && plan.menuAi
          ? t('Menünüzü fotoğraf, QR bağlantısı veya metinle ekleyin. Kaydetmeden önce fiyatları ve KDV oranlarını kontrol edin.')
          : next?.detail ?? t('Ayar kontrolü. Canlı satış onayı verilmedi.')}
      </Typography>
    </Box>
    <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap flexWrap="wrap" gap={1}>
      <Button component={Link} variant="contained" sx={{ minHeight: 44 }} state={origin} to={importMenu ? menu : setup}>
        {importMenu ? menuTitle : next ? t('Kurulum ve test') : t('Kasa provası')}
      </Button>
      {next?.key !== 'catalog' && next?.key !== 'business' && (
        <Button component={Link} sx={{ minHeight: 44 }} state={origin} to={menu}>{menuTitle}</Button>
      )}
      {importMenu && <Button component={Link} sx={{ minHeight: 44 }} state={origin} to={setup}>{t('Kurulum ve test')}</Button>}
      {refresh}
    </Stack>
    {query.data && <OpeningServices key={branchId} branchId={branchId} businessId={businessId} checks={query.data.checks} />}
  </Stack>;
}

export function OpeningGuide({ state, access }: { state: OnboardingState; access: MyAccess }) {
  const { accountId, view } = useSession();
  if (view || !isOwner(access) || !accountId || accountId !== access.account.id) return null;
  const origin = openingOrigin(access, state.business?.id, state.branch?.id);
  const pos = moduleOn(access, 'POS') && can(access, 'POS_MANAGE');
  const ai = moduleOn(access, 'AI') && can(access, 'AI_USE');
  const reports = moduleOn(access, 'SALES') && can(access, 'SALES_VIEW');
  return <Stack spacing={2} divider={<Divider />}>
    {pos && (state.business && state.branch
      ? <BranchGuide origin={origin} businessId={state.business.id} branchId={state.branch.id}
          label={state.business.name === state.branch.name ? state.branch.name : state.business.name + ' · ' + state.branch.name}
          withAi={ai || (moduleOn(access, 'AI') && can(access, 'AI_MANAGE'))} />
      : <Alert severity="warning">{t('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}</Alert>)}
    {(ai || reports) && <Box>
      <Typography variant="subtitle1" fontWeight={650}>{t('İlk gününüz')}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap flexWrap="wrap" gap={1}>
        {ai && <Button component={Link} variant="outlined" sx={{ minHeight: 44 }} state={origin} to={AI_PATH + '?sekme=asistan'}>
          {t('Asistana sorun')}
        </Button>}
        {reports && <Button component={Link} sx={{ minHeight: 44 }} state={origin} to={ai ? AI_PATH + '?sekme=bildirimler' : '/panel/raporlar/dosyalar?sekme=abonelikler'}>
          {t('Günlük özeti e-postayla alın')}
        </Button>}
      </Stack>
    </Box>}
  </Stack>;
}
