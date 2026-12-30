/**
 * Siparişler: durum, tedarikçi, arama ve tarih süzgeçli liste, sayaçlar,
 * Excel/CSV indirme ve sipariş ayrıntısı.
 */
import { pricedTotal } from '../../../lib/stock';
import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Chip, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { ORDER_FILTERS, type OrderFilter, type PurchaseOrder, usePurchaseOrders } from '../../../lib/purchasing';
import { stockQs } from '../../../lib/stock';
import { DayField, ExportButtons, Filters, SearchField, useUrlParam } from '../stock/common';
import { OrderDialog } from './OrderDetail';
import { OrderFormDialog } from './OrderForm';
import { type Column, ExternalStatusChip, OrderStatusChip, ResponsiveTable, SectionBar, SupplierSelect } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

export function OrdersTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const [status, setStatus] = useUrlParam('durum', 'ALL');
  const [supplierId, setSupplierId] = useUrlParam('tedarikci');
  const [text, setText] = useUrlParam('ara');
  const [from, setFrom] = useUrlParam('bas');
  const [to, setTo] = useUrlParam('bit');
  const [openId, setOpenId] = useUrlParam('siparis');
  const [creating, setCreating] = useState(false);
  const filter = (ORDER_FILTERS.some((f) => f.key === status) ? status : 'ALL') as OrderFilter;
  const f = { businessId: ctx.businessId, branchId: ctx.branchId, status: filter, supplierId: supplierId || undefined, q: text.trim() || undefined, from: from || undefined, to: to || undefined };
  const q = usePurchaseOrders(f);
  const suppliers = meta.suppliers.filter((s) => !ctx.businessId || s.businessId === ctx.businessId);
  const prices = meta.can.prices;
  const filtered = filter !== 'ALL' || !!supplierId || !!text.trim() || !!from || !!to;

  const columns: Column<PurchaseOrder>[] = [
    {
      id: 'no',
      header: t('Sipariş'),
      primary: true,
      cell: (o) => (
        <Link component="button" type="button" onClick={() => setOpenId(o.id)} aria-label={t('{no} siparişinin ayrıntısı', { no: o.no })} sx={{ fontWeight: 600 }}>
          {o.no}
        </Link>
      ),
    },
    {
      id: 'status',
      header: t('Durum'),
      primary: true,
      cell: (o) => (
        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
          <OrderStatusChip status={o.status} label={o.statusLabel} />
          <ExternalStatusChip external={o.external} />
          {o.overdue && <Chip size="small" color="error" variant="outlined" label={t('Gecikti')} />}
          {o.matches.some((m) => m.quantityDiff || m.priceDiff) && <Chip size="small" color="warning" variant="outlined" label={t('Fatura farkı')} />}
        </Stack>
      ),
    },
    { id: 'supplier', header: t('Tedarikçi'), cell: (o) => o.supplier.name },
    { id: 'date', header: t('Sipariş tarihi'), cell: (o) => fmtDate(o.orderDate) },
    { id: 'expected', header: t('Beklenen teslim'), cell: (o) => (o.expectedDate ? fmtDate(o.expectedDate) : '–') },
    { id: 'warehouse', header: t('Teslim yeri'), cell: (o) => `${o.branch.name} · ${o.warehouse.name}` },
    ...(prices ? [{ id: 'total', header: t('Tutar (KDV hariç)'), align: 'right' as const, cell: (o: PurchaseOrder) => (o.totalAmount === null ? '–' : pricedTotal(o.totalAmount, o.unpricedCount)) }] : []),
    { id: 'invoice', header: t('Fatura'), cell: (o) => (o.matches.length ? o.matches.map((m) => m.documentNo).join(', ') : '–') },
  ];

  const counts = q.data?.counts;
  const chip = (key: OrderFilter, label: string, n: number | undefined, color: 'default' | 'error' | 'warning' = 'default') => (
    <Chip
      key={key}
      size="small"
      label={`${label} (${n ?? 0})`}
      color={filter === key ? 'primary' : color}
      variant={filter === key ? 'filled' : 'outlined'}
      onClick={() => setStatus(filter === key ? 'ALL' : key)}
      aria-pressed={filter === key}
    />
  );

  return (
    <Box>
      <SectionBar title={t('Siparişler')}>
        {meta.can.manage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {t('Yeni sipariş')}
          </Button>
        )}
        <ExportButtons path={`/purchasing/orders/export${stockQs(f)}`} name="satin-alma-siparisleri" disabled={!q.data?.items.length} />
      </SectionBar>
      <Filters>
        <TextField select size="small" label={t('Durum')} value={filter} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 190 }}>
          {ORDER_FILTERS.map((o) => (
            <MenuItem key={o.key} value={o.key}>
              {t(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} allLabel={t('Bütün tedarikçiler')} />
        <SearchField value={text} onChange={setText} placeholder={t('Sipariş no ya da not')} />
        <DayField label={t('Başlangıç')} value={from} onChange={setFrom} />
        <DayField label={t('Bitiş')} value={to} onChange={setTo} />
      </Filters>
      {counts && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Sipariş sayaçları')}>
          {chip('OPEN', t('Açık'), counts.open)}
          {chip('OVERDUE', t('Geciken'), counts.overdue, 'error')}
          {chip('UNMATCHED', t('Faturası eşlenmemiş'), counts.unmatched, 'warning')}
          {chip('DRAFT', t('Taslak'), counts.drafts)}
        </Stack>
      )}
      {q.isPending ? (
        <Loading label={t('Siparişler yükleniyor')} />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.items.length ? (
        filtered ? (
          <EmptyState title={t('Bu süzgeçte sipariş yok')} text={t('Süzgeçleri değiştirin ya da temizleyin.')} />
        ) : (
          <EmptyState
            title={t('Henüz satın alma siparişi yok')}
            text={t('Siparişi elle açabilir, onaylı taleplerden ya da sipariş önerisinden oluşturabilirsiniz.')}
            action={
              meta.can.manage ? (
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
                  {t('Yeni sipariş')}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ResponsiveTable label={t('Satın alma siparişleri')} rows={q.data.items} columns={columns} rowKey={(o) => o.id} />
          {q.data.items.length >= 500 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {t('İlk 500 sipariş gösteriliyor; süzgeçle daraltın.')}
            </Typography>
          )}
        </>
      )}
      {creating && (
        <OrderFormDialog
          ctx={ctx}
          onClose={() => setCreating(false)}
          onSaved={(o) => {
            setCreating(false);
            setOpenId(o.id);
          }}
        />
      )}
      {openId && <OrderDialog id={openId} ctx={ctx} onClose={() => setOpenId('')} />}
    </Box>
  );
}
