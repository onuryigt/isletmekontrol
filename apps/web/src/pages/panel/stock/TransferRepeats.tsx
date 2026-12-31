/**
 * Sevkiyatta tekrar eden eksik ve hasar: hangi ürün, hangi yolda, kaç
 * sevkiyatın kaçında; öteki şubelere tam gidiyorsa sorun yolda ya da
 * teslimde, oraya da eksik gidiyorsa gönderen depodadır.
 */
import { Box, Button, Collapse, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { QuickTaskButton, type QuickTaskProps } from '../../../components/QuickTask';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';
import { fmtQty, stockQs } from '../../../lib/stock';
import { DIFFERENCE_REASON_LABEL, type DifferenceReason } from '../../../lib/stock2';

export interface TransferRepeat {
  productId: string;
  productName: string;
  unit: string;
  sourceWarehouseId: string;
  targetBranchId: string;
  source: { branchId: string; branchName: string; warehouseName: string };
  target: { branchId: string; branchName: string };
  shipments: number;
  badShipments: number;
  shortShipments: number;
  damagedShipments: number;
  sent: number;
  short: number;
  damaged: number;
  lossAmount: number | null;
  reason: DifferenceReason | null;
  lastDay: string;
  lastTransferId: string;
  origin: 'SOURCE' | 'ROUTE' | null;
  /** `hidden`: gönderen şubeyi görmediği için öteki sevkiyatları da görmüyor. */
  others: { shipments: number; badShipments: number; hidden?: boolean };
  task: { branchId: string; allowed: boolean };
}
export interface TransferRepeats { from: string; to: string; limited: boolean; items: TransferRepeat[] }

const routeOf = (r: TransferRepeat) => t('{kaynak} → {hedef}', { kaynak: `${r.source.branchName} / ${r.source.warehouseName}`, hedef: r.target.branchName });

const howOften = (r: TransferRepeat) => {
  const p = { toplam: r.shipments, n: r.badShipments };
  if (!r.damagedShipments) return t('{toplam} sevkiyatın {n} tanesi eksik geldi', p);
  if (!r.shortShipments) return t('{toplam} sevkiyatın {n} tanesi hasarlı geldi', p);
  return t('{toplam} sevkiyatın {n} tanesi eksik ya da hasarlı geldi', p);
};

const amounts = (r: TransferRepeat) => [
  t('Gönderilen {miktar}', { miktar: `${fmtQty(r.sent)} ${r.unit}` }),
  r.short > 0 ? t('eksik {miktar}', { miktar: `${fmtQty(r.short)} ${r.unit}` }) : '',
  r.damaged > 0 ? t('hasarlı {miktar}', { miktar: `${fmtQty(r.damaged)} ${r.unit}` }) : '',
].filter(Boolean).join(', ');

const compared = (r: TransferRepeat) =>
  r.others.shipments && !r.others.badShipments
    ? t('Aynı depodan öteki şubelere giden {toplam} sevkiyat tam ve sağlam geldi.', { toplam: r.others.shipments })
    : r.others.shipments
    ? t('Aynı depodan öteki şubelere giden {toplam} sevkiyatın {n} tanesi sorunlu.', { toplam: r.others.shipments, n: r.others.badShipments })
    : r.others.hidden
    ? t('Öteki şubelere gidenleri görme yetkiniz yok; sorunun yeri söylenemiyor.')
    : t('Bu ürün aynı depodan başka şubeye gitmemiş; sorunun yeri söylenemiyor.');

const advice = (r: TransferRepeat) =>
  r.origin === 'SOURCE' ? t('Önce gönderen depoda hazırlama ve tartıya bakın.') : r.origin === 'ROUTE' ? t('Önce taşımaya ve bu şubedeki teslim sayımına bakın.') : '';

const taskOf = (r: TransferRepeat): QuickTaskProps => ({
  branchId: r.task.branchId,
  title: t('Sevkiyatta tekrar eden sorun: {urun}', { urun: r.productName }),
  about: `${r.productName}, ${routeOf(r)}`,
  // Kayıp tutarı görevde yazmaz: görevi alan kişi maliyeti görmeyebilir.
  description: [routeOf(r), `${howOften(r)}. ${amounts(r)}.`, compared(r), advice(r)].filter(Boolean).join('\n'),
});

function Row({ r, onOpen }: { r: TransferRepeat; onOpen(id: string): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const about = `${r.productName}, ${routeOf(r)}`;
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{r.productName}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{routeOf(r)}</Typography>
      <Typography variant="body2">
        {howOften(r)}
        {!!r.lossAmount && ` · ${t('kayıp {tutar}', { tutar: fmtMoney(r.lossAmount) })}`}
      </Typography>
      {r.origin && <StatusBadge status={r.origin === 'SOURCE' ? 'critical' : 'behind'} label={r.origin === 'SOURCE' ? t('Sorun gönderen depoda') : t('Sorun yalnız bu şubede')} />}
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.5}>
        {r.task.allowed && <QuickTaskButton {...taskOf(r)} />}
        <Button size="small" color="inherit" aria-expanded={open} aria-controls={id} aria-label={t('Ayrıntı: {is}', { is: about })} onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>{open ? t('Ayrıntıyı gizle') : t('Ayrıntı')}</Button>
      </Stack>
      <Collapse in={open} id={id} unmountOnExit>
        <Stack spacing={0.5} alignItems="flex-start" sx={{ typography: 'body2', color: 'text.secondary', overflowWrap: 'anywhere' }}>
          <span>{amounts(r)}</span>
          {r.reason && r.reason !== 'SHORT' && r.reason !== 'DAMAGED' && <span>{t('En çok yazılan neden: {neden}', { neden: t(DIFFERENCE_REASON_LABEL[r.reason]) })}</span>}
          <span>{compared(r)}</span>
          {r.origin && <span>{advice(r)}</span>}
          <Button size="small" onClick={() => onOpen(r.lastTransferId)} sx={{ minHeight: 44, marginInlineStart: -1.5 }}>{t('Son sorunlu sevkiyatı aç ({tarih})', { tarih: fmtDate(r.lastDay) })}</Button>
        </Stack>
      </Collapse>
    </Box>
  );
}

export function TransferRepeatsPanel({ filter, onOpen }: { filter: { branchId?: string; warehouseId?: string; from: string; to: string }; onOpen(id: string): void }) {
  const id = useId();
  const [all, setAll] = useState(false);
  const q = useAccountQuery<TransferRepeats>('stock-transfer-differences', `/stock/transfer-differences/repeats${stockQs(filter)}`, true, ['repeats', stockQs(filter)]);
  // Eski sunucuda adres yoktur: bölüm hiç çizilmez.
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data?.items ?? [];
  if (!q.data || (!items.length && !q.data.limited)) return null;
  if (!items.length) return <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('Tekrar eden eksik ya da hasar bulunmadı. Çok sevkiyat var; yalnız en yenilerine bakıldı.')}</Typography>;
  return (
    <Box component="section" aria-labelledby={id} sx={{ mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2" fontWeight={600}>{t('Tekrar eden eksik ve hasar')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('Seçili tarihlerde aynı yolda en az iki kez eksik ya da hasarlı gelen ürünler.')}{q.data.limited && ` ${t('Çok sevkiyat var; yalnız en yenilerine bakıldı.')}`}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {(all ? items : items.slice(0, 3)).map((r) => <Row key={`${r.productId}-${r.sourceWarehouseId}-${r.targetBranchId}`} r={r} onOpen={onOpen} />)}
      </Box>
      {items.length > 3 && <Button size="small" onClick={() => setAll(!all)} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
    </Box>
  );
}
