/**
 * M15 + M12 (üstünlük turu): yayınlanan fiyat versiyonunun kasalara ulaşma
 * durumu (şube şube, kasa kasa) ve versiyondaki ürünlerden etiketi eski
 * fiyatla basılmış olanların sayısı (etiket sayfasına bağlantıyla).
 */
import { Alert, Box, Button, Card, Chip, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
import { REACH_LABEL, type ReachState, type VersionReach } from '../../../lib/posMenuUstun';
import { useAccountQuery } from '../../../lib/queries';
import { t as translate } from '../../../i18n';
import { mark, richText } from './richText';

const BADGE: Record<ReachState, 'ahead' | 'behind' | 'critical'> = { REACHED: 'ahead', WAITING: 'behind', OFFLINE: 'critical' };
export const LABELS_PATH = '/panel/satis-ekrani/etiketler';

export function VersionReachCard({ versionId }: { versionId: string }) {
  const ds = useDs();
  // Kasalar paketi çektikçe durum değişir; "Yenile" ile güncel durum okunur.
  const q = useAccountQuery<VersionReach>('pos-price-version-reach', `/pos/price-versions/${versionId}/reach`, true, [versionId]);
  if (q.error) return <ErrorAlert error={q.error} />;
  const r = q.data;
  if (!r || !r.published) return null;
  const all = r.total > 0 && r.reached === r.total;
  return (
    <Card variant="outlined" component="section" aria-labelledby="pv-reach-title" sx={{ p: 2, mb: 2 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
        <Typography id="pv-reach-title" component="h2" sx={{ fontWeight: 700 }}>
          {translate('Kasalara ulaşma')}
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography aria-live="polite" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
            {r.total ? translate('{reached}/{total} kasa yeni fiyatları aldı', { reached: r.reached, total: r.total }) : translate('Etkilenen şubelerde eşleşmiş kasa yok')}
          </Typography>
          <Button size="small" onClick={() => void q.refetch()} disabled={q.isFetching}>
            {translate('Yenile')}
          </Button>
        </Stack>
      </Stack>
      {!all && r.total > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('Kasa yeni fiyatları satış paketini yenileyince alır (yayında bütün kasalara bildirim gider). "Bekliyor" kalan kasa açık değilse açıldığında alır; 15 dakikadan uzun sessiz kasa çevrimdışı olabilir.')}
        </Typography>
      )}
      <Stack spacing={1}>
        {r.branches.map((b) => (
          <Box key={b.id} sx={{ border: `1px solid ${ds.line}`, borderRadius: 1.5, p: 1 }}>
            <Typography sx={{ fontWeight: 600, mb: 0.5 }}>
              {b.name} · {b.reached}/{b.total}
            </Typography>
            {b.terminals.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Eşleşmiş kasa yok.')}
              </Typography>
            ) : (
              <Box component="ul" aria-label={translate('{name} kasaları', { name: b.name })} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {b.terminals.map((t) => (
                  <Stack key={t.id} component="li" direction="row" spacing={0.75} alignItems="center">
                    <Typography variant="body2">{t.name}</Typography>
                    <StatusBadge status={BADGE[t.state]} label={translate(REACH_LABEL[t.state])} />
                    {t.catalogFetchedAt && (
                      <Typography variant="caption" color="text.secondary">
                        {translate('son paket {tarih}', { tarih: fmtDateTime(t.catalogFetchedAt) })}
                      </Typography>
                    )}
                  </Stack>
                ))}
              </Box>
            )}
          </Box>
        ))}
      </Stack>
      {r.relabel.items > 0 && (
        <Alert
          severity="warning"
          sx={{ mt: 1.5 }}
          action={
            <Button component={RouterLink} to={LABELS_PATH} size="small" color="inherit">
              {translate('Etiketlere git')}
            </Button>
          }
        >
          {richText(translate('Bu versiyondaki {n} ürünün rafta eski fiyatlı etiketi var. Etiket sayfasında "Fiyatı değişenleri seç" ile yeniden basın.', { n: mark('n') }), { n: <Chip size="small" label={r.relabel.items} component="span" /> })}
        </Alert>
      )}
    </Card>
  );
}
