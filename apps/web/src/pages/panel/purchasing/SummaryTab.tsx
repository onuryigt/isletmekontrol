/**
 * Özet: açık, geciken ve faturası eşlenmemiş siparişler, onay bekleyen talepler
 * ve taslaklar; en çok alım yapılan ve dikkat isteyen tedarikçiler. Her kutucuk
 * ilgili sekmeyi süzgeciyle açar.
 */
import { Box, Card, CardActionArea, Chip, Stack, Typography } from '@mui/material';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { usePurchaseSummary } from '../../../lib/purchasing';
import type { PurchasingCtx, TabKey } from './PurchasingPage';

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
  if (!grade) return <Chip size="small" variant="outlined" label="Puan yok" />;
  return <Chip size="small" color={gradeTone(grade)} label={`${grade} · ${score ?? '–'}`} aria-label={`Not ${grade}, puan ${score ?? 'yok'}`} />;
}

export function SummaryTab({ ctx }: { ctx: PurchasingCtx }) {
  const q = usePurchaseSummary({ businessId: ctx.businessId, branchId: ctx.branchId });
  if (q.isPending) return <Loading label="Özet yükleniyor" />;
  if (q.isError || !q.data) return <ErrorAlert error={q.error} />;
  const s = q.data;
  const to = (tab: TabKey, params: Record<string, string>) => () => ctx.go(tab, params);
  const empty = !s.openOrders && !s.pendingRequests && !s.draftOrders && !s.unmatchedOrders && !s.topSuppliers.length && !s.approvedRequests;
  return (
    <Stack spacing={3}>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', md: 'repeat(6, 1fr)' } }}>
        <Tile label="Açık siparişler" value={s.openOrders} note="Teslim bekleyen" onClick={to('siparisler', { durum: 'OPEN' })} />
        <Tile label="Geciken siparişler" value={s.overdueOrders} tone="error" note="Beklenen gün geçti" onClick={to('siparisler', { durum: 'OVERDUE' })} />
        <Tile label="Faturası eşlenmemiş" value={s.unmatchedOrders} tone="warning" note="Teslim alındı, fatura yok" onClick={to('siparisler', { durum: 'UNMATCHED' })} />
        <Tile label="Onay bekleyen talepler" value={s.pendingRequests} tone="warning" onClick={to('talepler', { talep: 'SUBMITTED' })} />
        <Tile label="Siparişe dönüşecek talepler" value={s.approvedRequests} note="Onaylı talepler" onClick={to('talepler', { talep: 'APPROVED' })} />
        <Tile label="Taslak siparişler" value={s.draftOrders} note="Onay bekliyor" onClick={to('siparisler', { durum: 'DRAFT' })} />
      </Box>
      {s.orderedAmount !== null && (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <Tile label="Sipariş tutarı (KDV hariç)" value={fmtMoney(s.orderedAmount)} note={`${fmtDate(s.range.from)} – ${fmtDate(s.range.to)}`} />
          <Tile label="Teslim alınan tutar" value={fmtMoney(s.receivedAmount ?? 0)} note={`${fmtDate(s.range.from)} – ${fmtDate(s.range.to)}`} />
        </Box>
      )}
      {empty ? (
        <EmptyState
          title="Henüz satın alma kaydı yok"
          text="Şubeler ihtiyaçlarını talep olarak açabilir ya da sipariş önerisinden tek tıkla sipariş oluşturabilirsiniz."
        />
      ) : (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
          <Card variant="outlined" component="section" aria-label="En çok alım yapılan tedarikçiler" sx={{ p: 2 }}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1 }}>
              En çok alım yapılan tedarikçiler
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
                          {fmtMoney(t.orderedAmount)}
                        </Typography>
                      )}
                      <GradeChip grade={t.grade} score={t.score} />
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Bu dönemde onaylanmış sipariş yok.
              </Typography>
            )}
          </Card>
          <Card variant="outlined" component="section" aria-label="Dikkat isteyen tedarikçiler" sx={{ p: 2 }}>
            <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1 }}>
              Dikkat isteyen tedarikçiler
            </Typography>
            {s.attention.length ? (
              <Stack spacing={1}>
                {s.attention.map((a) => (
                  <CardActionArea key={a.supplier.id} onClick={to('tedarikciler', {})} sx={{ borderRadius: 1, p: 0.5 }} aria-label={`${a.supplier.name} karnesini aç`}>
                    <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2">{a.supplier.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {a.late} geç teslim · {a.shortOrders} eksik teslimli sipariş
                        </Typography>
                      </Box>
                      <GradeChip grade={a.grade} score={a.score} />
                    </Stack>
                  </CardActionArea>
                ))}
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Notu C ya da D olan tedarikçi yok.
              </Typography>
            )}
          </Card>
        </Box>
      )}
    </Stack>
  );
}
