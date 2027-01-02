/**
 * Tedarikçiler: dönemlik karne (puan, not, zamanında teslim, karşılama, eksik
 * teslim, fiyat sapması, teslim süresi, açık/geciken/eşlenmemiş siparişler),
 * Excel/CSV indirme ve tedarikçi başına teslim takvimi.
 */
import { pricedTotal } from '../../../lib/stock';
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, FormLabel, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { permilleText, type PurchaseSupplier, rateText, type ScoreRow, scheduleText, useScorecard, WEEKDAYS } from '../../../lib/purchasing';
import { stockQs } from '../../../lib/stock';
import { DayField, ExportButtons, Filters, kurusOf, MoneyField, tlInput, useUrlParam } from '../stock/common';
import { type Column, ResponsiveTable, SectionBar, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { SupplierCardDialog } from './SupplierCardDialog';
import { GradeChip } from './SummaryTab';
import { currentLocale, t } from '../../../i18n';

export function SuppliersTab({ ctx }: { ctx: PurchasingCtx }) {
  const { meta } = ctx;
  const [from, setFrom] = useUrlParam('bas');
  const [to, setTo] = useUrlParam('bit');
  const f = { businessId: ctx.businessId, branchId: ctx.branchId, from: from || undefined, to: to || undefined };
  const q = useScorecard(f);
  const [editing, setEditing] = useState<PurchaseSupplier | null>(null);
  const [cardId, setCardId] = useUrlParam('karne');
  const suppliers = meta.suppliers.filter((s) => !ctx.businessId || s.businessId === ctx.businessId);
  const canManage = (businessId: string) => meta.businesses.find((b) => b.id === businessId)?.canManage ?? false;
  const supplierOf = (id: string) => meta.suppliers.find((s) => s.id === id);

  const columns: Column<ScoreRow>[] = [
    { id: 'name', header: t('Tedarikçi'), primary: true, cell: (r) => (meta.acceptsRejected ? <Link component="button" type="button" variant="body2" onClick={() => setCardId(r.supplier.id)} sx={{ fontWeight: 600, textAlign: 'start', minHeight: { xs: 44, md: 0 } }} aria-label={t('{name} karnesini aç', { name: r.supplier.name })}>{r.supplier.name}</Link> : <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.supplier.name}</Typography>) },
    {
      id: 'score',
      header: t('Puan|skor'),
      primary: true,
      cell: (r) => (
        <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
          <GradeChip grade={r.grade} score={r.score} />
          {r.belowAlert && <Chip size="small" color="error" variant="outlined" label={t('Eşiğin altında ({esik})', { esik: q.data?.scoreAlert ?? '' })} />}
        </Stack>
      ),
    },
    { id: 'orders', header: t('Sipariş'), align: 'right', cell: (r) => r.orders },
    { id: 'onTime', header: t('Zamanında'), align: 'right', cell: (r) => `${rateText(r.onTimeRate)}${r.late ? t(' ({late} geç)', { late: r.late }) : ''}` },
    { id: 'fill', header: t('Karşılama'), align: 'right', cell: (r) => rateText(r.fillRate) },
    { id: 'short', header: t('Eksik teslim'), align: 'right', cell: (r) => r.shortOrders },
    ...(meta.acceptsRejected ? [{ id: 'reject', header: t('Geri çevrilen'), align: 'right' as const, cell: (r: ScoreRow) => `${rateText(r.rejectRate ?? null)}${r.rejectedAmount ? ` (${fmtMoney(r.rejectedAmount)})` : ''}` }] : []),
    { id: 'price', header: t('Fiyat sapması'), align: 'right', cell: (r) => permilleText(r.avgPriceDeviationPermille) },
    { id: 'lead', header: t('Ort. teslim'), align: 'right', cell: (r) => (r.avgLeadDays === null ? '–' : t('{n} gün', { n: r.avgLeadDays.toLocaleString(currentLocale()) })) },
    { id: 'open', header: t('Açık / geciken / eşlenmemiş'), align: 'right', cell: (r) => `${r.openOrders} / ${r.overdueOrders} / ${r.unmatchedOrders}` },
    ...(q.data?.rows.some((r) => r.orderedAmount !== null) ? [{ id: 'amount', header: t('Sipariş tutarı'), align: 'right' as const, cell: (r: ScoreRow) => (r.orderedAmount === null ? '–' : pricedTotal(r.orderedAmount, r.orderedUnpricedCount)) }] : []),
    {
      id: 'schedule',
      header: t('Teslim takvimi'),
      cell: (r) => {
        const s = supplierOf(r.supplier.id);
        return (
          <Stack direction="row" spacing={0.5} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="caption">{scheduleText(s?.schedule)}</Typography>
            {s && canManage(s.businessId) && (
              <Button size="small" onClick={() => setEditing(s)} aria-label={t('{name} teslim takvimini düzenle', { name: r.supplier.name })}>
                {t('Düzenle')}
              </Button>
            )}
          </Stack>
        );
      },
    },
  ];

  const scheduleColumns: Column<PurchaseSupplier>[] = [
    { id: 'name', header: t('Tedarikçi'), primary: true, cell: (s) => <Typography variant="body2" sx={{ fontWeight: 600 }}>{s.name}</Typography> },
    { id: 'days', header: t('Teslim günleri'), cell: (s) => scheduleText(s.schedule) },
    { id: 'min', header: t('En az sipariş'), align: 'right', cell: (s) => (s.schedule?.minOrderAmount ? fmtMoney(s.schedule.minOrderAmount) : '–') },
    { id: 'email', header: t('Sipariş e-postası'), cell: (s) => s.email ?? '–' },
    {
      id: 'edit',
      header: t('İşlem|eylem'),
      cell: (s) =>
        canManage(s.businessId) ? (
          <Button size="small" onClick={() => setEditing(s)} aria-label={t('{name} teslim takvimini düzenle', { name: s.name })}>
            {t('Teslim takvimi')}
          </Button>
        ) : (
          '–'
        ),
    },
  ];

  return (
    <Stack spacing={3}>
      <Box>
        <SectionBar title={t('Tedarikçi karnesi')}>
          <ExportButtons path={`/purchasing/scorecard/export${stockQs(f)}`} name="tedarikci-karnesi" disabled={!q.data?.rows.length} />
        </SectionBar>
        <Filters>
          <DayField label={t('Başlangıç')} value={from} onChange={setFrom} />
          <DayField label={t('Bitiş')} value={to} onChange={setTo} />
          {q.data && (
            <Typography variant="caption" color="text.secondary">
              {t('Dönem:')}{' '}{fmtDate(q.data.range.from)} – {fmtDate(q.data.range.to)}
            </Typography>
          )}
        </Filters>
        {q.isPending ? (
          <Loading label={t('Karne yükleniyor')} />
        ) : q.isError || !q.data ? (
          <ErrorAlert error={q.error} />
        ) : !q.data.rows.length ? (
          <EmptyState title={t('Bu dönemde onaylanmış sipariş yok')} text={t('Karne, onaylanan siparişlerin teslim ve fatura bilgilerinden hesaplanır.')} />
        ) : (
          <>
            <ResponsiveTable label={t('Tedarikçi karnesi')} rows={q.data.rows} columns={columns} rowKey={(r) => r.supplier.id} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {t('Puan: zamanında teslim %40, karşılama %40, fiyat istikrarı %20. Not A ≥ 90, B ≥ 75, C ≥ 60, D altı.')}
              {meta.acceptsRejected && ` ${t('Geri çevrilen mal karşılama payını düşürür.')}`}
            </Typography>
          </>
        )}
      </Box>
      <Box>
        <SectionBar title={t('Teslim takvimleri')} />
        {suppliers.length ? (
          <ResponsiveTable label={t('Teslim takvimleri')} rows={suppliers} columns={scheduleColumns} rowKey={(s) => s.id} />
        ) : (
          <EmptyState title={t('Tedarikçi yok')} text={t('Cari hesaplarda tedarikçi olarak işaretlenen kişi ve firmalar burada görünür.')} />
        )}
      </Box>
      {cardId && meta.acceptsRejected && <SupplierCardDialog key={cardId} onSupplier={setCardId} supplier={supplierOf(cardId) ?? { id: cardId, name: q.data?.rows.find((r) => r.supplier.id === cardId)?.supplier.name ?? t('Tedarikçi') }} filter={f} onOrder={(id) => ctx.go('siparisler', { siparis: id })} onClose={() => setCardId('')} />}
      {editing && <ScheduleDialog supplier={editing} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

function ScheduleDialog({ supplier, onClose }: { supplier: PurchaseSupplier; onClose(): void }) {
  const s = supplier.schedule;
  const [days, setDays] = useState<number[]>(s?.weekdays ?? []);
  const [lead, setLead] = useState(String(s?.leadDays ?? 1));
  const [min, setMin] = useState(tlInput(s?.minOrderAmount ?? null));
  const [email, setEmail] = useState(s?.email ?? '');
  const [note, setNote] = useState(s?.note ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const save = usePurchaseMutation((api, body: unknown) => api.put(`/purchasing/schedules/${supplier.id}`, body));
  const submit = () => {
    setFormError(null);
    const leadDays = Number(lead);
    if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 60) return setFormError(t('Kaç gün önceden sipariş verileceği 0 ile 60 arasında olmalı.'));
    const minOrderAmount = min.trim() ? kurusOf(min) : null;
    if (min.trim() && minOrderAmount === null) return setFormError(t('En az sipariş tutarı geçersiz.'));
    save.mutate({ businessId: supplier.businessId, weekdays: [...days].sort(), leadDays, minOrderAmount, email: email.trim() || null, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Teslim takvimi:')}{' '}{supplier.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Box>
            <FormLabel component="legend" sx={{ fontSize: 13 }}>
              {t('Teslim günleri (hiçbiri seçilmezse her gün)')}
            </FormLabel>
            <FormGroup row>
              {WEEKDAYS.map((d) => (
                <FormControlLabel
                  key={d.n}
                  control={<Checkbox size="small" checked={days.includes(d.n)} onChange={(e) => setDays((all) => (e.target.checked ? [...all, d.n] : all.filter((x) => x !== d.n)))} />}
                  label={t(d.label)}
                />
              ))}
            </FormGroup>
          </Box>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField size="small" type="number" label={t('Kaç gün önceden sipariş')} value={lead} onChange={(e) => setLead(e.target.value)} slotProps={{ htmlInput: { min: 0, max: 60 } }} />
            <MoneyField label={t('En az sipariş tutarı')} value={min} onChange={setMin} placeholder={t('Yok')} />
          </Box>
          <TextField size="small" type="email" label={t('Sipariş e-postası')} value={email} onChange={(e) => setEmail(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
          <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline slotProps={{ htmlInput: { maxLength: 300 } }} />
          {formError && <Alert severity="warning">{formError}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
