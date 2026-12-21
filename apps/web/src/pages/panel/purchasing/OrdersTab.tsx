/**
 * Siparişler: durum, tedarikçi, arama ve tarih süzgeçli liste, sayaçlar,
 * Excel/CSV indirme ve sipariş ayrıntısı.
 */
import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Chip, Link, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { ORDER_FILTERS, type OrderFilter, type PurchaseOrder, usePurchaseOrders } from '../../../lib/purchasing';
import { stockQs } from '../../../lib/stock';
import { DayField, ExportButtons, Filters, SearchField, useUrlParam } from '../stock/common';
import { OrderDialog } from './OrderDetail';
import { OrderFormDialog } from './OrderForm';
import { type Column, OrderStatusChip, ResponsiveTable, SectionBar, SupplierSelect } from './parts';
import type { PurchasingCtx } from './PurchasingPage';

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
      header: 'Sipariş',
      primary: true,
      cell: (o) => (
        <Link component="button" type="button" onClick={() => setOpenId(o.id)} aria-label={`${o.no} siparişinin ayrıntısı`} sx={{ fontWeight: 600 }}>
          {o.no}
        </Link>
      ),
    },
    {
      id: 'status',
      header: 'Durum',
      primary: true,
      cell: (o) => (
        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
          <OrderStatusChip status={o.status} label={o.statusLabel} />
          {o.overdue && <Chip size="small" color="error" variant="outlined" label="Gecikti" />}
          {o.matches.some((m) => m.quantityDiff || m.priceDiff) && <Chip size="small" color="warning" variant="outlined" label="Fatura farkı" />}
        </Stack>
      ),
    },
    { id: 'supplier', header: 'Tedarikçi', cell: (o) => o.supplier.name },
    { id: 'date', header: 'Sipariş tarihi', cell: (o) => fmtDate(o.orderDate) },
    { id: 'expected', header: 'Beklenen teslim', cell: (o) => (o.expectedDate ? fmtDate(o.expectedDate) : '–') },
    { id: 'warehouse', header: 'Teslim yeri', cell: (o) => `${o.branch.name} · ${o.warehouse.name}` },
    ...(prices ? [{ id: 'total', header: 'Tutar (KDV hariç)', align: 'right' as const, cell: (o: PurchaseOrder) => (o.totalAmount === null ? '–' : fmtMoney(o.totalAmount)) }] : []),
    { id: 'invoice', header: 'Fatura', cell: (o) => (o.matches.length ? o.matches.map((m) => m.documentNo).join(', ') : '–') },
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
      <SectionBar title="Siparişler">
        {meta.can.manage && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            Yeni sipariş
          </Button>
        )}
        <ExportButtons path={`/purchasing/orders/export${stockQs(f)}`} name="satin-alma-siparisleri" disabled={!q.data?.items.length} />
      </SectionBar>
      <Filters>
        <TextField select size="small" label="Durum" value={filter} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 190 }}>
          {ORDER_FILTERS.map((o) => (
            <MenuItem key={o.key} value={o.key}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} allLabel="Bütün tedarikçiler" />
        <SearchField value={text} onChange={setText} placeholder="Sipariş no ya da not" />
        <DayField label="Başlangıç" value={from} onChange={setFrom} />
        <DayField label="Bitiş" value={to} onChange={setTo} />
      </Filters>
      {counts && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Sipariş sayaçları">
          {chip('OPEN', 'Açık', counts.open)}
          {chip('OVERDUE', 'Geciken', counts.overdue, 'error')}
          {chip('UNMATCHED', 'Faturası eşlenmemiş', counts.unmatched, 'warning')}
          {chip('DRAFT', 'Taslak', counts.drafts)}
        </Stack>
      )}
      {q.isPending ? (
        <Loading label="Siparişler yükleniyor" />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} />
      ) : !q.data.items.length ? (
        filtered ? (
          <EmptyState title="Bu süzgeçte sipariş yok" text="Süzgeçleri değiştirin ya da temizleyin." />
        ) : (
          <EmptyState
            title="Henüz satın alma siparişi yok"
            text="Siparişi elle açabilir, onaylı taleplerden ya da sipariş önerisinden oluşturabilirsiniz."
            action={
              meta.can.manage ? (
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
                  Yeni sipariş
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ResponsiveTable label="Satın alma siparişleri" rows={q.data.items} columns={columns} rowKey={(o) => o.id} />
          {q.data.items.length >= 500 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              İlk 500 sipariş gösteriliyor; süzgeçle daraltın.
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
