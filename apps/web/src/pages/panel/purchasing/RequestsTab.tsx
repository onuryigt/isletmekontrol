/**
 * Talepler: şubenin ürün ihtiyacı. Açma, onaylama / reddetme (dört göz: açan
 * kişi karar veremez), geri çekme; onaylı talepleri seçip taslak siparişe
 * dönüştürme. Tedarikçisi bilinmeyen satırlarda tedarikçi seçtiren ara adım.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { apiCode, apiDetails, type PurchaseOrder, type PurchaseRequest, REQUEST_FILTERS, type RequestFilter, usePurchaseRequests } from '../../../lib/purchasing';
import { useSafePost } from '../../../lib/safePost';
import { fmtQty, useProductLookup } from '../../../lib/stock';
import { DayField, Filters, ReasonDialog, todayKey, useUrlParam, WarehouseSelect } from '../stock/common';
import { buildLines, type Column, type LineDraft, LinesEditor, newLine, RequestStatusChip, ResponsiveTable, SectionBar, SupplierSelect, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

export function RequestsTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const [status, setStatus] = useUrlParam('talep', 'OPEN');
  const filter = (REQUEST_FILTERS.some((f) => f.key === status) ? status : 'OPEN') as RequestFilter;
  const q = usePurchaseRequests({ businessId: ctx.businessId, branchId: ctx.branchId, status: filter });
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [rejecting, setRejecting] = useState<PurchaseRequest | null>(null);
  const [cancelling, setCancelling] = useState<PurchaseRequest | null>(null);
  const [supplierStep, setSupplierStep] = useState<string[] | null>(null);
  const [created, setCreated] = useState<PurchaseOrder[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const approve = usePurchaseMutation((api, id: string) => api.post<PurchaseRequest>(`/purchasing/requests/${id}/approve`, { note: null }));
  const reject = usePurchaseMutation((api, v: { id: string; note: string }) => api.post<PurchaseRequest>(`/purchasing/requests/${v.id}/reject`, { note: v.note }));
  const cancel = usePurchaseMutation((api, id: string) => api.post<PurchaseRequest>(`/purchasing/requests/${id}/cancel`));
  const toOrders = usePurchaseMutation((api, body: { requestIds: string[]; suppliers?: { requestLineId: string; supplierId: string }[] }) =>
    api.post<{ orders: PurchaseOrder[] }>('/purchasing/requests/to-orders', body),
  );

  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const orderable = items.filter((r) => r.can.order);
  const chosen = selected.filter((id) => orderable.some((r) => r.id === id));

  const convert = (suppliers?: { requestLineId: string; supplierId: string }[]) => {
    setCreated(null);
    toOrders.mutate(
      { requestIds: chosen, ...(suppliers ? { suppliers } : {}) },
      {
        onSuccess: (res) => {
          setSupplierStep(null);
          setSelected([]);
          setCreated(res.orders);
        },
        onError: (e) => {
          if (apiCode(e) === 'SUPPLIER_REQUIRED') setSupplierStep(apiDetails<{ lineIds?: string[] }>(e)?.lineIds ?? []);
        },
      },
    );
  };

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const columns: Column<PurchaseRequest>[] = [
    ...(meta.can.manage
      ? [
          {
            id: 'pick',
            header: t('Seç'),
            primary: true,
            cell: (r: PurchaseRequest) =>
              r.can.order ? <Checkbox size="small" checked={chosen.includes(r.id)} onChange={() => toggle(r.id)} slotProps={{ input: { 'aria-label': t('{no} talebini seç', { no: r.no }) } }} sx={{ p: 0.5 }} /> : null,
          },
        ]
      : []),
    { id: 'no', header: t('Talep|stok'), primary: true, cell: (r) => <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.no}</Typography> },
    { id: 'status', header: t('Durum'), primary: true, cell: (r) => <RequestStatusChip status={r.status} label={r.statusLabel} /> },
    { id: 'where', header: t('Şube · depo'), cell: (r) => `${r.branch.name} · ${r.warehouse.name}` },
    {
      id: 'lines',
      header: t('Ürünler'),
      cell: (r) => (
        <Box>
          {r.lines.map((l) => (
            <Typography key={l.id} variant="body2" component="div">
              {l.product.name}: {fmtQty(l.quantity)} {l.unit.abbreviation}
              {l.order && (
                <Chip size="small" variant="outlined" label={l.order.no} onClick={() => ctx.openOrder(l.order!.id)} sx={{ ml: 0.5 }} aria-label={t('{no} siparişini aç', { no: l.order.no })} />
              )}
            </Typography>
          ))}
        </Box>
      ),
    },
    { id: 'needed', header: t('İhtiyaç tarihi'), cell: (r) => (r.neededBy ? fmtDate(r.neededBy) : '–') },
    {
      id: 'by',
      header: t('Talep eden'),
      cell: (r) => (
        <Box>
          <Typography variant="body2">{r.requestedByName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {fmtDateTime(r.createdAt)}
          </Typography>
          {r.note && (
            <Typography variant="caption" color="text.secondary" display="block">
              {t('Not:')}{' '}{r.note}
            </Typography>
          )}
          {r.decidedByName && (
            <Typography variant="caption" color={r.status === 'REJECTED' ? 'error' : 'text.secondary'} display="block">
              {r.status === 'REJECTED' ? t('Reddeden: {kisi}', { kisi: r.decidedByName }) : t('Karar: {kisi}', { kisi: r.decidedByName })}
              {r.decisionNote ? ` · ${r.decisionNote}` : ''}
            </Typography>
          )}
        </Box>
      ),
    },
    {
      id: 'actions',
      header: t('İşlemler|eylem'),
      cell: (r) =>
        r.can.decide || r.can.cancel ? (
          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
            {r.can.decide && (
              <Button size="small" variant="outlined" color="success" disabled={approve.isPending} onClick={() => approve.mutate(r.id, { onSuccess: () => setNotice(t('{no} onaylandı.', { no: r.no })) })} aria-label={t('{no} talebini onayla', { no: r.no })}>
                {t('Onayla')}
              </Button>
            )}
            {r.can.decide && (
              <Button size="small" color="error" onClick={() => setRejecting(r)} aria-label={t('{no} talebini reddet', { no: r.no })}>
                {t('Reddet')}
              </Button>
            )}
            {r.can.cancel && (
              <Button size="small" onClick={() => setCancelling(r)} aria-label={t('{no} talebini geri çek', { no: r.no })}>
                {t('Geri çek')}
              </Button>
            )}
          </Stack>
        ) : r.status === 'SUBMITTED' ? (
          <Typography variant="caption" color="text.secondary">
            {t('Başka bir yetkili onaylamalı')}
          </Typography>
        ) : (
          '–'
        ),
    },
  ];

  return (
    <Box>
      <SectionBar title={t('Talepler')}>
        {meta.can.manage && (
          <Button variant="outlined" disabled={!chosen.length || toOrders.isPending} onClick={() => convert()}>
            {t('Siparişe dönüştür')}{chosen.length ? ` (${chosen.length})` : ''}
          </Button>
        )}
        {meta.can.request && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {t('Yeni talep|stok')}
          </Button>
        )}
      </SectionBar>
      <Filters>
        <TextField select size="small" label={t('Durum')} value={filter} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 220 }}>
          {REQUEST_FILTERS.map((o) => (
            <MenuItem key={o.key} value={o.key}>
              {t(o.label)}
              {q.data && o.key !== 'OPEN' && o.key !== 'ALL' ? ` (${q.data.counts[o.key] ?? 0})` : ''}
            </MenuItem>
          ))}
        </TextField>
        {meta.can.manage && (
          <Typography variant="caption" color="text.secondary">
            {t('Onaylı talepleri seçip siparişe dönüştürün; satırlar tedarikçi ve depoya göre taslak siparişlere ayrılır.')}
          </Typography>
        )}
      </Filters>
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {created && (
        <Alert severity="success" onClose={() => setCreated(null)} sx={{ mb: 2 }}>
          {t('{n} taslak sipariş oluşturuldu:', { n: created.length })}{' '}
          {created.map((o, i) => (
            <span key={o.id}>
              {i > 0 && ', '}
              <Button size="small" onClick={() => ctx.openOrder(o.id)} sx={{ minWidth: 0, p: 0, verticalAlign: 'baseline' }}>
                {o.no} ({o.supplier.name})
              </Button>
            </span>
          ))}
        </Alert>
      )}
      {toOrders.error && apiCode(toOrders.error) !== 'SUPPLIER_REQUIRED' ? <ErrorAlert error={toOrders.error} /> : null}
      <ErrorAlert error={approve.error} />
      {q.isPending ? (
        <Loading label={t('Talepler yükleniyor|stok')} />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} />
      ) : !items.length ? (
        <EmptyState
          title={filter === 'OPEN' ? t('Açık talep yok|stok') : t('Bu durumda talep yok')}
          text={t('Şube ihtiyacını talep olarak açar; yetkili onaylar ve onaylı talepler siparişe dönüştürülür.')}
          action={
            meta.can.request ? (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
                {t('Yeni talep|stok')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ResponsiveTable label={t('Satın alma talepleri')} rows={items} columns={columns} rowKey={(r) => r.id} />
      )}

      {creating && <RequestDialog ctx={ctx} onClose={() => setCreating(false)} onSaved={(r) => { setCreating(false); setNotice(t('{no} talebi açıldı; onay bekliyor.', { no: r.no })); }} />}
      {rejecting && (
        <ReasonDialog
          title={t('{no} talebini reddet', { no: rejecting.no })}
          text={t('Ret gerekçesi talebi açan kişiye görünür.')}
          confirmLabel={t('Reddet')}
          minLength={1}
          busy={reject.isPending}
          error={reject.error}
          onClose={() => setRejecting(null)}
          onConfirm={(note) => reject.mutate({ id: rejecting.id, note }, { onSuccess: () => setRejecting(null) })}
        />
      )}
      <ConfirmDialog
        open={!!cancelling}
        title={t('Talebi geri çek')}
        text={cancelling ? t('{no} talebi geri çekilir ve onaya düşmez.', { no: cancelling.no }) : ''}
        confirmLabel={t('Geri çek')}
        danger
        busy={cancel.isPending}
        error={cancel.error}
        onClose={() => setCancelling(null)}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id, { onSuccess: () => setCancelling(null) })}
      />
      {supplierStep && (
        <SupplierStepDialog
          ctx={ctx}
          lineIds={supplierStep}
          requests={items.filter((r) => chosen.includes(r.id))}
          busy={toOrders.isPending}
          error={apiCode(toOrders.error) === 'SUPPLIER_REQUIRED' ? null : toOrders.error}
          onClose={() => setSupplierStep(null)}
          onConfirm={(suppliers) => convert(suppliers)}
        />
      )}
    </Box>
  );
}

/** Siparişe dönüştürmede tedarikçisi bilinmeyen satırlar için tedarikçi seçimi. */
function SupplierStepDialog(props: {
  ctx: PurchasingCtx;
  lineIds: string[];
  requests: PurchaseRequest[];
  busy: boolean;
  error: unknown;
  onClose(): void;
  onConfirm(suppliers: { requestLineId: string; supplierId: string }[]): void;
}) {
  const lines = props.requests.flatMap((r) => r.lines.filter((l) => props.lineIds.includes(l.id)).map((l) => ({ ...l, request: r })));
  const [picked, setPicked] = useState<Record<string, string>>({});
  const missing = lines.some((l) => !picked[l.id]);
  return (
    <Dialog open onClose={props.busy ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Tedarikçi seçin')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Bu ürünler daha önce hiçbir tedarikçiden alınmamış. Her satır için tedarikçi seçin; aynı tedarikçiye giden satırlar tek siparişte toplanır.')}
          </Typography>
          {lines.map((l) => (
            <Box key={l.id}>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                {l.product.name}: {fmtQty(l.quantity)} {l.unit.abbreviation} ({l.request.no})
              </Typography>
              <SupplierSelect
                label={t('{name} tedarikçisi', { name: l.product.name })}
                suppliers={props.ctx.meta.suppliers.filter((s) => s.businessId === l.request.businessId)}
                value={picked[l.id] ?? ''}
                onChange={(id) => setPicked((p) => ({ ...p, [l.id]: id }))}
                required
                fullWidth
              />
            </Box>
          ))}
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={missing || props.busy} onClick={() => props.onConfirm(lines.map((l) => ({ requestLineId: l.id, supplierId: picked[l.id] })))}>
          {t('Siparişleri oluştur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RequestDialog({ ctx, onClose, onSaved }: { ctx: PurchasingCtx; onClose(): void; onSaved(r: PurchaseRequest): void }) {
  const { meta } = ctx;
  const warehouses = meta.warehouses.filter((w) => (!ctx.businessId || w.businessId === ctx.businessId) && (!ctx.branchId || w.branchId === ctx.branchId));
  const [warehouseId, setWarehouseId] = useState(warehouses.length === 1 ? warehouses[0].id : '');
  const businessId = meta.warehouses.find((w) => w.id === warehouseId)?.businessId;
  const lookup = useProductLookup(businessId, !!businessId);
  const [neededBy, setNeededBy] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()]);
  const [formError, setFormError] = useState<string | null>(null);
  const safe = useSafePost();
  const save = usePurchaseMutation((api, body: object) => safe.post<PurchaseRequest>(api, '/purchasing/requests', body));
  const submit = () => {
    setFormError(null);
    if (!warehouseId) return setFormError(t('Depoyu seçin.'));
    const built = buildLines(lines, false);
    if (built.error) return setFormError(built.error);
    save.mutate({ warehouseId, neededBy: neededBy || null, note: note.trim() || null, lines: built.lines }, { onSuccess: onSaved });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('Yeni talep|stok')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <WarehouseSelect label={t('İhtiyaç olan depo')} warehouses={warehouses} value={warehouseId} onChange={setWarehouseId} required fullWidth />
            <DayField label={t('İhtiyaç tarihi')} value={neededBy} onChange={setNeededBy} min={todayKey()} fullWidth />
          </Box>
          {!businessId ? (
            <Typography variant="body2" color="text.secondary">
              {t('Ürün eklemek için önce depoyu seçin.')}
            </Typography>
          ) : lookup.isError ? (
            <ErrorAlert error={lookup.error} />
          ) : lookup.isPending ? (
            <Loading label={t('Ürünler yükleniyor')} rows={1} />
          ) : (
            <LinesEditor products={lookup.data?.items ?? []} units={lookup.data?.units ?? []} lines={lines} onChange={setLines} fill={{ businessId, warehouseId }} />
          )}
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Talebi gönder|stok')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
