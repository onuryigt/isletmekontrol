/**
 * Özet: açık, geciken ve faturası eşlenmemiş siparişler, onay bekleyen talepler
 * ve taslaklar; en çok alım yapılan ve dikkat isteyen tedarikçiler. Her kutucuk
 * ilgili sekmeyi süzgeciyle açar.
 */
import { pricedTotal } from '../../../lib/stock';
import { Box, Card, CardActionArea, Chip, Stack, Typography } from '@mui/material';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { usePurchaseSummary } from '../../../lib/purchasing';
import { SavingsCard } from './SavingsCard';
import type { PurchasingCtx, TabKey } from './PurchasingPage';
import { t as translate } from '../../../i18n';

function Tile(props: { label: string; value: string | number; note?: string; tone?: 'warning' | 'error'; onClick?(): void }) {
  const body = (
    <Box sx={{ p: 2 }}>
      <Typography component="h3" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', m: 0 }}>
        {props.label}
      </Typography>
      <Typography component="p" sx={{ fontSize: 26, fontWeight: 650, fontVariantNumeric: 'tabular-nums', color: props.tone && Number(props.value) > 0 ? `${props.tone}.main` : 'text.primary' }}>
        {props.value}
      </Typography>
      {props.note && (
        <Typography variant="caption" color="text.secondary">
          {props.note}
        </Typography>
      )}
    </Box>
  );
  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      {props.onClick ? (
        <CardActionArea onClick={props.onClick} aria-label={`${props.label}: ${props.value}`} sx={{ height: '100%' }}>
          {body}
        </CardActionArea>
      ) : (
        <Box component="section" aria-label={props.label}>
          {body}
        </Box>
      )}
    </Card>
  );
}

const gradeTone = (g: string | null) => (g === 'A' ? 'success' : g === 'B' ? 'info' : g === 'C' ? 'warning' : g === 'D' ? 'error' : 'default');

export function GradeChip({ grade, score }: { grade: string | null; score: number | null }) {
  if (!grade) return <Chip size="small" variant="outlined" label={translate('Puan yok|skor')} />;
  return <Chip size="small" color={gradeTone(grade)} label={`${grade} · ${score ?? '–'}`} aria-label={translate('Not {not}, puan {puan}', { not: grade, puan: score ?? translate('yok') })} />;
}

export function SummaryTab({ ctx }: { ctx: PurchasingCtx }) {
  const q = usePurchaseSummary({ businessId: ctx.businessId, branchId: ctx.branchId });
  if (q.isPending) return <Loading label={translate('Özet yükleniyor')} />;
  if (q.isError || !q.data) return <ErrorAlert error={q.error} />;
  const s = q.data;
  const to = (tab: TabKey, params: Record<string, string>) => () => ctx.go(tab, params);
  const empty = !s.openOrders && !s.pendingRequests && !s.draftOrders && !s.unmatchedOrders && !s.topSuppliers.length && !s.approvedRequests;
  return (
    <Stack spacing={3}>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', lg: 'repeat(6, 1fr)' } }}>
        <Tile label={translate('Açık siparişler')} value={s.openOrders} note={translate('Teslim bekleyen')} onClick={to('siparisler', { durum: 'OPEN' })} />
        <Tile label={translate('Geciken siparişler')} value={s.overdueOrders} tone="error" note={translate('Beklenen gün geçti')} onClick={to('siparisler', { durum: 'OVERDUE' })} />
        <Tile label={translate('Faturası eşlenmemiş')} value={s.unmatchedOrders} tone="warning" note={translate('Teslim alındı, fatura yok')} onClick={to('siparisler', { durum: 'UNMATCHED' })} />
        <Tile label={translate('Onay bekleyen talepler|stok')} value={s.pendingRequests} tone="warning" onClick={to('talepler', { talep: 'SUBMITTED' })} />
        <Tile label={translate('Siparişe dönüşecek talepler')} value={s.approvedRequests} note={translate('Onaylı talepler')} onClick={to('talepler', { talep: 'APPROVED' })} />
        <Tile label={translate('Taslak siparişler')} value={s.draftOrders} note={translate('Onay bekliyor')} onClick={to('siparisler', { durum: 'DRAFT' })} />
      </Box>
      {s.orderedAmount !== null && (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <Tile label={translate('Sipariş tutarı (KDV hariç)')} value={pricedTotal(s.orderedAmount, s.orderedUnpricedCount)} note={`${fmtDate(s.range.from)} – ${fmtDate(s.range.to)}`} />
          <Tile label={translate('Teslim alınan tutar')} value={pricedTotal(s.receivedAmount, s.receivedUnpricedCount)} note={`${fmtDate(s.range.from)} – ${fmtDate(s.range.to)}`} />
        </Box>
      )}
      <SavingsCard businessId={ctx.businessId} branchId={ctx.branchId} />
      {empty ? (
        <EmptyState
          title={translate('Henüz satın alma kaydı yok')}
          text={translate('Şubeler ihtiyaçlarını talep olarak açabilir ya da sipariş önerisinden tek tıkla sipariş oluşturabilirsiniz.')}
        />
      ) : (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
          <Card variant="outlined" component="section" aria-label={translate('En çok alım yapılan tedarikçiler')} sx={{ p: 2 }}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1 }}>
              {translate('En çok alım yapılan tedarikçiler')}
            </Typography>
            {s.topSuppliers.length ? (
              <Stack spacing={1}>
                {s.topSuppliers.map((t) => (
                  <Stack key={t.supplier.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      {t.supplier.name}
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {t.orderedAmount !== null && (
                        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {pricedTotal(t.orderedAmount, t.orderedUnpricedCount)}
                        </Typography>
                      )}
                      <GradeChip grade={t.grade} score={t.score} />
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {translate('Bu dönemde onaylanmış sipariş yok.')}
              </Typography>
            )}
          </Card>
          <Card variant="outlined" component="section" aria-label={translate('Dikkat isteyen tedarikçiler')} sx={{ p: 2 }}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1 }}>
              {translate('Dikkat isteyen tedarikçiler')}
            </Typography>
            {s.attention.length ? (
              <Stack spacing={1}>
                {s.attention.map((a) => (
                  <CardActionArea key={a.supplier.id} onClick={to('tedarikciler', {})} sx={{ borderRadius: 1, p: 0.5 }} aria-label={translate('{name} karnesini aç', { name: a.supplier.name })}>
                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2">{a.supplier.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {translate('{gec} geç teslim · {eksik} eksik teslimli sipariş', { gec: a.late, eksik: a.shortOrders })}
                        </Typography>
                      </Box>
                      <GradeChip grade={a.grade} score={a.score} />
                    </Stack>
                  </CardActionArea>
                ))}
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {translate('Notu C ya da D olan tedarikçi yok.')}
              </Typography>
            )}
          </Card>
        </Box>
      )}
    </Stack>
  );
}
