/**
 * Canlı nabız şeridi: şu an içeride olan kişi, bugünkü ciro ve son satış,
 * onay bekleyen işler türüne göre. Dakikada bir tazelenir; kişinin yetkisi
 * olmayan alan sunucudan hiç gelmez. Gösterecek bir şey yoksa şerit çizilmez.
 */
import { Box, Link, Stack } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import type { ApprovalSummary } from '../../api/phase41';
import { useDs } from '../../design/ds';
import { fmtMoneyWhole, timeOf } from '../../lib/format';
import type { PanoPulse } from '../../lib/pano';
import { can, canAny } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import { currentLocale, t as translate } from '../../i18n';

const REFRESH_MS = 60_000;

function Item({ label, value, to }: { label: string; value: string; to?: string }) {
  const body = (
    <>
      <Box component="span" sx={{ color: 'text.secondary' }}>
        {label}
      </Box>{' '}
      <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>
        {value}
      </Box>
    </>
  );
  return (
    <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
      {to ? (
        <Link component={RouterLink} to={to} underline="hover" color="inherit">
          {body}
        </Link>
      ) : (
        body
      )}
    </Box>
  );
}

export function PulseStrip() {
  const ds = useDs();
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const allowed = access?.role.isOwner || can(access, 'BOSS_VIEW');
  const pulse = useQuery({
    queryKey: ['pano-pulse', accountId, 'strip'],
    queryFn: () => api.get<PanoPulse>('/overview/pulse'),
    enabled: !!accountId && allowed,
    refetchInterval: REFRESH_MS,
    retry: false,
  });
  const approvals = useQuery({
    queryKey: ['approvals', accountId, 'summary'],
    queryFn: () => api.get<ApprovalSummary>('/approvals/summary'),
    // Menüdeki sayaç aynı anda sorar; açılışta ikinci istek gitmesin.
    staleTime: 10_000,
    enabled: !!accountId && allowed && !!pulse.data && canAny(access, ['LEAVE_APPROVE', 'SHIFT_MANAGE', 'ATTENDANCE_MANAGE']),
  });
  const p = pulse.data;
  const mixed = (p?.currencies?.length ?? 0) > 1;
  if (!allowed || !p || (p.inside === null && p.todayNet === null && !mixed)) return null;
  const waiting = (approvals.data?.tabs ?? []).filter((t) => t.available && t.count > 0);
  return (
    <Box
      component="aside"
      aria-label={translate('Canlı durum')}
      sx={{ borderBottom: `1px solid ${ds.line}`, bgcolor: ds.surface2, px: { xs: 2, sm: 3 }, py: 0.75, fontSize: 12.5, overflowX: 'auto' }}
    >
      <Stack direction="row" spacing={2.5} alignItems="center">
        <Box component="span" aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: ds.good, flexShrink: 0 }} />
        {p.inside !== null && <Item label={translate('İçeride')} value={translate('{n} kişi', { n: p.inside })} to="/panel/giris-cikis" />}
        {mixed ? (
          <Item label={translate('Bugün ciro')} value={translate('Birden çok para birimi')} to="/panel/satislar" />
        ) : p.todayNet !== null && <Item label={translate('Bugün ciro')} value={fmtMoneyWhole(p.todayNet, p.currency)} to="/panel/satislar" />}
        {(mixed || p.todayNet !== null) && p.lastSaleAt && <Item label={translate('Son satış')} value={timeOf(p.lastSaleAt)} />}
        {waiting.length > 0 && (
          <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {translate('Onay bekliyor:')}
            </Box>{' '}
            {waiting.map((t, i) => (
              <Box component="span" key={t.key}>
                {i > 0 && ' · '}
                <Link component={RouterLink} to={`/panel/onaylar?sekme=${t.key}`} underline="hover" color="inherit" sx={{ fontWeight: 600 }}>
                  {t.count} {t.label.toLocaleLowerCase(currentLocale())}
                </Link>
              </Box>
            ))}
          </Box>
        )}
        <Box component="span" sx={{ ml: 'auto !important', pl: 2.5, color: 'text.secondary', whiteSpace: 'nowrap' }}>
          {translate('{saat} itibarıyla', { saat: timeOf(p.asOf) })}
        </Box>
      </Stack>
    </Box>
  );
}
