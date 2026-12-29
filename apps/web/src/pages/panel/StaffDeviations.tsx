/**
 * "Kişiye göre sapma": personelin iptal, iade ve indirim oranı, kendi ve
 * şubesinin geçmişiyle yan yana. Hesap sunucudadır; ekran sonucu suçlama gibi
 * göstermez ve verisi yetmeyen kişi için "sorun yok" demez.
 */
import { Alert, Box, Button, Card, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge, type Status } from '../../components/ui';
import { fmtDate, fmtNumber } from '../../lib/format';
import { HISTORY_DAYS, type ReceiptFilters } from '../../lib/receipts';
import { type DeviationMetric, type DeviationRow, deviationsPath, useSaleDeviations } from '../../lib/saleDeviations';
import { numberFormat, t as translate, tx } from '../../i18n';
import { ReceiptPager } from './ReceiptAlerts';

const pct = (n: number) => `%${numberFormat({ maximumFractionDigits: 1 }).format(n)}`;
const numeric = { fontVariantNumeric: 'tabular-nums' } as const;

const STATUS: Record<DeviationRow['status'], { status: Status; label: string }> = {
  DEVIATES: { status: 'behind', label: tx('Geçmişinden farklı') },
  NORMAL: { status: 'info', label: tx('Belirgin fark yok') },
  INSUFFICIENT: { status: 'info', label: tx('Karşılaştırmaya yetecek fiş yok') },
};

/** Oranın neye dayandığı; indirimde oran tutardandır, sayılar ayrıca yazılır. */
function basisText(m: DeviationMetric): string {
  const v = { sayi: fmtNumber(m.events, 0), toplam: fmtNumber(m.receipts, 0) };
  if (m.metric === 'CANCEL') return translate('{toplam} fişin {sayi} tanesi iptal', v);
  if (m.metric === 'RETURN') return translate('{toplam} satış fişine karşılık {sayi} iade', v);
  return translate('Tutara göre; {toplam} satış fişinin {sayi} tanesinde indirim var', v);
}

function Metric({ m }: { m: DeviationMetric }) {
  const past = [
    m.ownRate !== null && translate('kendi geçmişi {oran}', { oran: pct(m.ownRate) }),
    m.branchRate !== null && translate('şube geçmişi {oran}', { oran: pct(m.branchRate) }),
  ].filter(Boolean);
  return (
    <Box component="li" sx={{ minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary">
        {m.label}
      </Typography>
      <Typography sx={{ fontSize: 18, fontWeight: 600, color: m.deviates ? 'warning.main' : 'text.primary', ...numeric }}>{pct(m.rate)}</Typography>
      <Typography variant="body2" sx={numeric}>
        {past.length ? past.join(' · ') : translate('Geçmişle karşılaştırılamadı')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={numeric}>
        {basisText(m)}
      </Typography>
    </Box>
  );
}

function Person({ row, onOpen }: { row: DeviationRow; onOpen?: () => void }) {
  const badge = STATUS[row.status];
  const name = row.name ?? translate('Belirtilmemiş');
  return (
    <Card component="li" sx={{ p: 2 }}>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h3" sx={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {row.branchName}
            {row.membershipId ? '' : ` · ${translate('kasadaki ad, bir personelle eşleşmemiş')}`}
          </Typography>
        </Box>
        <StatusBadge status={badge.status} label={translate(badge.label)} />
      </Stack>
      {(row.reasons.length > 0 || row.insufficient.length > 0) && (
        <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
          {[...row.reasons, ...row.insufficient.map((i) => i.text)].map((text) => (
            <Typography component="li" variant="body2" key={text}>
              {text}
            </Typography>
          ))}
        </Box>
      )}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 1.5, p: 0, display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' } }}>
        {row.metrics.map((m) => (
          <Metric key={m.metric} m={m} />
        ))}
      </Box>
      {onOpen && (
        <Link component="button" type="button" onClick={onOpen} aria-label={translate('{ad}: şüpheli işlemlerini göster', { ad: name })} sx={{ mt: 1, minHeight: 44, textAlign: 'left' }}>
          {translate('Şüpheli işlemlerini göster')}
        </Link>
      )}
    </Card>
  );
}

export function StaffDeviations({ filters, update, enabled }: { filters: ReceiptFilters; update(patch: Partial<ReceiptFilters>): void; enabled: boolean }) {
  const q = useSaleDeviations(deviationsPath(filters), enabled);
  const data = q.error ? undefined : q.data;
  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
        <TextField select size="small" label={translate('Karşılaştırılan geçmiş')} value={filters.historyDays} onChange={(e) => update({ historyDays: Number(e.target.value) })} sx={{ minWidth: 220 }}>
          {HISTORY_DAYS.map((d) => (
            <MenuItem key={d} value={d}>
              {translate('Önceki {n} gün', { n: d })}
            </MenuItem>
          ))}
        </TextField>
        {data && (
          <Typography variant="body2" color="text.secondary">
            {translate('{bas} – {bit} arasındaki geçmişle karşılaştırılır.', { bas: fmtDate(data.history.from), bit: fmtDate(data.history.to) })}
          </Typography>
        )}
      </Stack>
      <Alert severity="info" sx={{ mb: 2 }}>
        {translate('Fark tek başına bir hata ya da suç göstermez; görev, vardiya ya da kampanya değişmiş olabilir.')}
        {data && ` ${translate('Bir oran, kişinin ve şubenin geçmişinin en az {kat} katı ve {puan} puan üstündeyse farklı sayılır.', { kat: data.rules.factor, puan: data.rules.minPoints })}`}
      </Alert>
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {enabled && q.isPending && <Loading label={translate('Karşılaştırma hazırlanıyor')} />}
      {data && data.rows.length === 0 && (
        <EmptyState
          title={translate('Bu aralıkta karşılaştırılacak kişi yok')}
          text={translate('Kasa, fişle birlikte personeli gönderdiğinde burada görünür. Tarihi ya da şubeyi değiştirerek tekrar bakabilirsiniz.')}
          action={filters.staffId ? <Button variant="outlined" onClick={() => update({ staffId: '' })}>{translate('Bütün personeli göster')}</Button> : undefined}
        />
      )}
      {data && data.rows.length > 0 && (
        <Box sx={{ opacity: q.isPlaceholderData ? 0.6 : 1 }}>
          <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 1 }}>
            {translate('{toplam} kişi, {sapan} tanesi geçmişinden farklı', { toplam: fmtNumber(data.total, 0), sapan: fmtNumber(data.deviating, 0) })}
          </Typography>
          <Stack component="ul" spacing={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {data.rows.map((r, i) => (
              <Person
                key={`${r.branchId}:${r.membershipId ?? `${r.name ?? ''}:${i}`}`}
                row={r}
                onOpen={r.membershipId ? () => update({ alertView: 'list', branchId: r.branchId, staffId: r.membershipId!, alertKind: 'ALL', review: 'ALL' }) : undefined}
              />
            ))}
          </Stack>
          <ReceiptPager total={data.total} page={filters.page} onPage={(page) => update({ page })} />
        </Box>
      )}
    </>
  );
}
