/**
 * Tedarikçi karnesinin ayrıntısı: puanın dayandığı oranlar, geri çevrilen malın
 * nedenleri ve dönemdeki son on teslimat. Sözleşme: docs/sozlesme/teslimde-ret.md
 */
import { Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { currentLocale, t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { permilleText, rateText, REJECT_REASON_LABEL, type RejectReason, type SupplierDelivery, useSupplierScorecard } from '../../../lib/purchasing';
import { fmtQty } from '../../../lib/stock';
import { useNarrow } from './parts';
import { GradeChip } from './SummaryTab';
import { ProductProblems, SupplierChange } from './SupplierWhy';

/** Tanınmayan yeni neden ham kodla değil "Başka neden" diye görünür. */
const reasonText = (r: RejectReason) => t(REJECT_REASON_LABEL[r] ?? REJECT_REASON_LABEL.OTHER);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      {children}
    </Box>
  );
}

function Delivery({ d, onOrder }: { d: SupplierDelivery; onOrder(id: string): void }) {
  return (
    <Card variant="outlined" component="li" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {fmtDate(d.receiptDate)}
        </Typography>
        <Link component="button" type="button" variant="body2" onClick={() => onOrder(d.order.id)} sx={{ minHeight: { xs: 44, md: 0 } }}>
          {t('Sipariş {no}', { no: d.order.no })}
        </Link>
        {d.late !== null && <Chip size="small" variant="outlined" color={d.late ? 'warning' : 'success'} label={d.late ? t('Geç geldi') : t('Zamanında geldi')} />}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
        {[d.branch.name, d.order.expectedDate ? t('Beklenen {gun}', { gun: fmtDate(d.order.expectedDate) }) : null, d.receivedByName ? t('Teslim alan {ad}', { ad: d.receivedByName }) : null].filter(Boolean).join(' · ')}
      </Typography>
      <Typography variant="body2">
        {t('Kabul edilen {n} satır', { n: d.acceptedLines })}
        {d.acceptedAmount !== null && ` · ${fmtMoney(d.acceptedAmount)}`}
      </Typography>
      {d.rejected.map((r, i) => (
        <Typography key={i} variant="body2" color="error" sx={{ overflowWrap: 'anywhere' }}>
          {t('Geri çevrilen: {urun} {miktar} {birim} ({neden})', { urun: r.product.name, miktar: fmtQty(r.quantity), birim: r.unit, neden: reasonText(r.reason) })}
        </Typography>
      ))}
    </Card>
  );
}

export function SupplierCardDialog(props: { onSupplier(id: string): void; supplier: { id: string; name: string }; filter: { businessId?: string; branchId?: string; from?: string; to?: string }; onOrder(id: string): void; onClose(): void }) {
  const narrow = useNarrow();
  const q = useSupplierScorecard(props.supplier.id, props.filter);
  const d = q.data;
  const c = d?.card;
  return (
    <Dialog open onClose={props.onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="tedarikci-karne-baslik">
      <DialogTitle id="tedarikci-karne-baslik">{t('{name} karnesi', { name: d?.supplier.name || props.supplier.name })}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading label={t('Karne yükleniyor')} />}
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        {d && (
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Typography variant="body2" color="text.secondary">
                {t('Dönem:')} {fmtDate(d.range.from)} – {fmtDate(d.range.to)}
              </Typography>
              {c && <GradeChip grade={c.grade} score={c.score} />}
              {c?.belowAlert && <Chip size="small" color="error" variant="outlined" label={t('Eşiğin altında ({esik})', { esik: d.scoreAlert ?? '' })} />}
            </Stack>
            {c ? (
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' } }}>
                <StatTile label={t('Zamanında')} value={rateText(c.onTimeRate)} note={c.late ? t('{n} geç teslim', { n: c.late }) : undefined} />
                <StatTile label={t('Karşılama')} value={rateText(c.fillRate)} note={c.shortOrders ? t('{n} eksik teslim', { n: c.shortOrders }) : undefined} />
                <StatTile label={t('Geri çevrilen')} value={rateText(c.rejectRate ?? null)} note={c.rejectedAmount ? fmtMoney(c.rejectedAmount) : undefined} />
                <StatTile label={t('Fiyat sapması')} value={permilleText(c.avgPriceDeviationPermille)} />
                <StatTile label={t('Ort. teslim')} value={c.avgLeadDays === null ? '–' : t('{n} gün', { n: c.avgLeadDays.toLocaleString(currentLocale()) })} />
                <StatTile label={t('Sipariş')} value={c.orders.toLocaleString(currentLocale())} note={c.overdueOrders ? t('{n} geciken', { n: c.overdueOrders }) : undefined} />
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {t('Bu dönemde onaylanmış sipariş yok.')}
              </Typography>
            )}
            {d.card && d.change && (
              <Section title={t('Önceki döneme göre')}>
                <SupplierChange change={d.change} />
              </Section>
            )}
            {!!d.problems?.total && (
              <Section title={t('Sorunun geldiği ürünler')}>
                <ProductProblems problems={d.problems} onOrder={props.onOrder} onSupplier={props.onSupplier} />
              </Section>
            )}
            {d.rejectReasons.length > 0 && (
              <Section title={t('Geri çevirme nedenleri')}>
                <Stack component="ul" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                  {d.rejectReasons.map((r) => (
                    <Stack key={r.reason} component="li" direction="row" justifyContent="space-between" spacing={2}>
                      <Typography variant="body2">
                        {reasonText(r.reason)} · {t('{n} satır', { n: r.lines })}
                      </Typography>
                      <Typography variant="body2">{r.amount === null ? '–' : fmtMoney(r.amount)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Section>
            )}
            <Section title={t('Son teslimatlar')}>
              {d.deliveries.length ? (
                <Stack component="ul" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                  {d.deliveries.map((x) => (
                    <Delivery key={x.id} d={x} onOrder={props.onOrder} />
                  ))}
                </Stack>
              ) : (
                <EmptyState title={t('Bu dönemde teslimat yok')} />
              )}
            </Section>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
