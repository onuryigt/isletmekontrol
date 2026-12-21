import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CheckIcon from '@mui/icons-material/Check';
import { Box, Button, Stack, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { t } from '../../i18n';
import { POS_PATHS } from '../../lib/posPanel';
import { useSession } from '../../lib/session';

const services = ['tables', 'counter', 'delivery', 'qr'] as const;
export type OpeningService = typeof services[number];
type Plan = { keepName: boolean; editing: boolean; suggestions: OpeningService[]; choices: Partial<Record<OpeningService, boolean>> };
const empty: Plan = { keepName: false, editing: false, suggestions: [], choices: {} };

export function serviceNames() {
  return { tables: t('Masalar ve salonlar'), delivery: t('Paket servis'), counter: t('Hızlı satış'), qr: t('QR menü') };
}

/** Sekmeye dönünce şube kontrolü yenilenir ve seçici yeniden kurulur.
 * Açık panelde seçimler ve adın elle belirlendiği bilgisi saklanır. Ad ve iletişim
 * bilgileri tutulmaz. Oturum veya hesap değişiminde sorgu belleği boşaltılır. */
export function useOpeningServices(businessId?: string, branchId?: string) {
  const { accountId, user, view } = useSession();
  const client = useQueryClient();
  const key = ['opening-services', accountId, user?.id, businessId, branchId];
  const active = !!accountId && !!user?.id && !!businessId && !!branchId && !view;
  const { data } = useQuery<Plan>({ queryKey: key, enabled: false, gcTime: Infinity, queryFn: () => empty });
  const plan = active && data ? data : empty;
  const selected = services.filter(id => plan.choices[id] ?? plan.suggestions.includes(id));
  return {
    selected,
    editing: plan.editing,
    keepName: plan.keepName,
    protectName(keepName: boolean) {
      if (active && keepName !== plan.keepName) client.setQueryData<Plan>(key, old => ({ ...(old ?? empty), keepName }));
    },
    toggleEditor() {
      if (active) client.setQueryData<Plan>(key, old => {
        const current = old ?? empty;
        return { ...current, editing: !current.editing };
      });
    },
    suggest(ids: OpeningService[]) {
      if (active) client.setQueryData<Plan>(key, old => ({
        ...(old ?? empty), suggestions: services.filter(id => ids.includes(id)),
      }));
    },
    toggle(id: OpeningService) {
      if (active) client.setQueryData<Plan>(key, old => {
        const current = old ?? empty;
        const checked = current.choices[id] ?? current.suggestions.includes(id);
        return { ...current, choices: { ...current.choices, [id]: !checked } };
      });
    },
  };
}

export function ServicePicker({ plan }: { plan: ReturnType<typeof useOpeningServices> }) {
  const names = serviceNames();
  const title = t('Hangi hizmetleri sunuyorsunuz?');
  return <Stack spacing={0.75} role="group" aria-label={title}>
    <Typography fontWeight={600} variant="body2">{title}</Typography>
    <Typography variant="caption" color="text.secondary">
      {t('Seçimler bu sayfa yenilenene kadar rehberi düzenler. İşletme ayarlarını değiştirmez.')}
    </Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 170px), 1fr))', gap: 1 }}>
      {services.map(id => {
        const selected = plan.selected.includes(id);
        return <Button key={id} aria-pressed={selected} onClick={() => plan.toggle(id)} type="button"
          startIcon={selected ? <CheckIcon /> : undefined} color={selected ? 'primary' : 'inherit'}
          variant="outlined" sx={{ minHeight: 46, borderColor: selected ? 'primary.main' : 'divider',
            bgcolor: selected ? 'action.selected' : undefined }}>
          {names[id]}
        </Button>;
      })}
    </Box>
  </Stack>;
}

type ServiceProps = {
  businessId: string; branchId: string;
  checks: { key: string; status: string; detail: string; marketPaused?: boolean }[];
};

export function OpeningServices({ businessId, branchId, checks }: ServiceProps) {
  const plan = useOpeningServices(businessId, branchId);
  const edit = plan.editing;
  const names = serviceNames();
  const scope = '?' + new URLSearchParams({ sube: branchId, isletme: businessId, rehber: '1' });
  const stage = (adim: string) => POS_PATHS.setup + '?' + new URLSearchParams({ sube: branchId, adim });
  const targets = {
    tables: { to: POS_PATHS.floor + scope, check: 'floor', hint: t('Salon ve masalar') },
    counter: { to: stage('ekip'), check: '', hint: t('Kasa profilinde hızlı satışı ve personel PIN’lerini kontrol edin.') },
    delivery: { to: stage('paket'), check: '', hint: t('Paket kanallarını ve kurye tercihlerinizi kontrol edin.') },
    qr: { to: '/panel/satis-ekrani/paket/menu' + scope, check: 'qr', hint: t('QR ve mobil menü') },
  };
  return <Stack spacing={1}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
      {!!plan.selected.length && <Typography variant="subtitle2">{t('Önerilen kurulum adımları')}</Typography>}
      <Button onClick={plan.toggleEditor} aria-expanded={edit} sx={{ minHeight: 44 }}>
        {edit ? t('Kapat') : plan.selected.length ? t('Hizmetleri düzenle') : t('Hizmet seçin')}
      </Button>
    </Stack>
    {edit && <ServicePicker plan={plan} />}
    {plan.selected.map(id => {
      const item = targets[id];
      const check = checks.find(c => c.key === item.check);
      // Durdurulmuş veya belirsiz bir özellik için yayın bağlantısı sunma.
      const unavailable = item.check !== '' && (!check || check.marketPaused || check.status === 'blocked');
      return <Box key={id} sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 0.5 }}>
        {unavailable ? <Typography variant="body2" fontWeight={600} sx={{ pt: 1 }}>{names[id]}</Typography> :
          <Button component={Link} to={item.to} endIcon={<ArrowForwardIcon />}
            sx={{ width: '100%', minHeight: 44, justifyContent: 'space-between', px: 0, textAlign: 'start' }}>{names[id]}</Button>}
        <Typography variant="body2" color="text.secondary">
          {check?.detail || (unavailable ? t('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.') : item.hint)}
        </Typography>
      </Box>;
    })}
  </Stack>;
}
