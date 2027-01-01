/**
 * Teslim alınacaklar: mal kabul eden kişinin (yalnız stok girişi izni olsa da)
 * işine yarayan görünüm. Teslim bekleyen siparişler beklenen güne göre
 * (gecikenler, bugün, sonraki günler) sıralanır; fiyat gösterilmez. Sipariş
 * açılınca "Teslim al" ayrıntıdan yapılır. Altında tedarikçilerin teslim
 * takvimi ve iletişim bilgisi (fiyatsız) durur.
 */
import { Box, Button, Chip, Stack, Typography } from '@mui/material';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { type PurchaseOrder, scheduleText, usePurchaseOrders } from '../../../lib/purchasing';
import { useUrlParam } from '../stock/common';
import { OrderDialog } from './OrderDetail';
import { type Column, ExternalStatusChip, OrderStatusChip, ResponsiveTable, SectionBar } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function ReceiveTab({ ctx }: { ctx: PurchasingCtx }) {
  const [openId, setOpenId] = useUrlParam('siparis');
  const q = usePurchaseOrders({ businessId: ctx.businessId, branchId: ctx.branchId, status: 'TO_RECEIVE' });
  const today = todayIso();
  const items = [...(q.data?.items ?? [])].sort((a, b) => (a.expectedDate ?? '9999').localeCompare(b.expectedDate ?? '9999') || a.no.localeCompare(b.no));
  const when = (o: PurchaseOrder) => (!o.expectedDate ? 'none' : o.expectedDate < today ? 'late' : o.expectedDate === today ? 'today' : 'later');

  const columns: Column<PurchaseOrder>[] = [
    { id: 'no', header: t('Sipariş'), primary: true, cell: (o) => <strong>{o.no}</strong> },
    {
      id: 'when',
      header: t('Beklenen teslim'),
      primary: true,
      cell: (o) => (
        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ alignItems: 'center' }}>
          <span>{o.expectedDate ? fmtDate(o.expectedDate) : '–'}</span>
          {when(o) === 'late' && <Chip size="small" color="error" variant="outlined" label={t('Gecikti')} />}
          {when(o) === 'today' && <Chip size="small" color="primary" label={t('Bugün')} />}
        </Stack>
      ),
    },
    { id: 'status', header: t('Durum'), cell: (o) => (
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        <OrderStatusChip status={o.status} label={o.statusLabel} />
        <ExternalStatusChip external={o.external} />
      </Stack>
    ) },
    { id: 'supplier', header: t('Tedarikçi'), cell: (o) => o.supplier.name },
    { id: 'warehouse', header: t('Teslim yeri'), cell: (o) => `${o.branch.name} · ${o.warehouse.name}` },
    { id: 'lines', header: t('Kalem|stok'), cell: (o) => t('{n} kalem bekliyor', { n: o.lines.filter((l) => l.remaining > 0).length }) },
    {
      id: 'act',
      header: '',
      align: 'right',
      cell: (o) => (
        <Button size="small" variant={when(o) === 'today' || when(o) === 'late' ? 'contained' : 'outlined'} onClick={() => setOpenId(o.id)} aria-label={t('{no} siparişini teslim al', { no: o.no })}>
          {t('Teslim al|stok')}
        </Button>
      ),
    },
  ];

  const suppliers = ctx.meta.suppliers.filter((s) => (!ctx.businessId || s.businessId === ctx.businessId) && s.schedule);

  return (
    <Box>
      <SectionBar title={t('Teslim alınacak siparişler')} />
      <ErrorAlert error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : items.length === 0 ? (
        <EmptyState title={t('Teslim bekleyen sipariş yok')} text={t('Onaylanan ya da tedarikçiye gönderilen siparişler burada beklenen güne göre görünür.')} />
      ) : (
        <ResponsiveTable label={t('Teslim alınacak siparişler')} rows={items} columns={columns} rowKey={(o) => o.id} />
      )}
      {suppliers.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <SectionBar title={t('Tedarikçi teslim günleri')} />
          <ResponsiveTable
            label={t('Tedarikçi teslim günleri')}
            rows={suppliers}
            rowKey={(s) => s.id}
            columns={[
              { id: 'name', header: t('Tedarikçi'), primary: true, cell: (s) => s.name },
              { id: 'days', header: t('Teslim takvimi'), primary: true, cell: (s) => scheduleText(s.schedule) },
              { id: 'contact', header: t('İletişim'), cell: (s) => [s.phone, s.email].filter(Boolean).join(' · ') || '–' },
              { id: 'note', header: t('Not'), cell: (s) => s.schedule?.note || '–' },
            ]}
          />
          <Typography variant="caption" color="text.secondary">
            {t('Tutar ve tedarikçi karnesi yalnız fiyat görme izni olana gösterilir.')}
          </Typography>
        </Box>
      )}
      {openId && <OrderDialog id={openId} ctx={ctx} receiveNow onClose={() => setOpenId('')} />}
    </Box>
  );
}
