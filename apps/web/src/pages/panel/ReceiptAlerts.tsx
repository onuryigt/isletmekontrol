/**
 * Fişler sayfasının "Şüpheli işlemler" sekmesi (37. aşama): dönemin özeti,
 * kişi ve şube kırılımı, incelenecek fişlerin listesi, şube kuralları.
 * Bir fişin şüpheli olup olmadığını sunucu şubenin kurallarına göre hesaplar.
 */
import DownloadIcon from '@mui/icons-material/Download';
import TuneIcon from '@mui/icons-material/Tune';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  InputAdornment,
  Link,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import type { UseQueryResult } from '@tanstack/react-query';
import { FormEvent, type ReactNode, useEffect, useState } from 'react';

import type { SaleAlertBranchSettings, SaleAlertCounts, SaleAlertRow, SaleAlertSummary } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney, fmtPct } from '../../lib/format';
import { SALE_RULES_INVALIDATE, useAccountMutation, useSaleAlerts, useSaleAlertSettings } from '../../lib/queries';
import {
  ALERT_KINDS,
  alertExportPath,
  alertsPath,
  type AlertKindFilter,
  PAGE_SIZE,
  type ReceiptFilters,
  receiptTitle,
  reviewBadge,
  REVIEW_FILTERS,
  type ReviewFilter,
  type RulesBody,
  type RulesForm,
  rulesFormToBody,
  rulesToForm,
  suspiciousBadge,
} from '../../lib/receipts';
import { useSession } from '../../lib/session';
import { ReviewDialog } from './ReceiptDetail';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const count = (n: number) => n.toLocaleString('tr-TR');

type Update = (patch: Partial<ReceiptFilters>) => void;

export function ReceiptAlerts({
  filters,
  update,
  summary,
  enabled,
  membershipId,
}: {
  filters: ReceiptFilters;
  update: Update;
  summary: UseQueryResult<SaleAlertSummary>;
  enabled: boolean;
  /** Kişinin kendi üyeliği: kendi fişini inceleyemez. */
  membershipId: string | undefined;
}) {
  const { api } = useSession();
  const list = useSaleAlerts(alertsPath(filters), enabled);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [reviewing, setReviewing] = useState<SaleAlertRow | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState(false);

  async function downloadCsv() {
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(alertExportPath(filters, 'suspicious'), `supheli-islemler_${filters.from}_${filters.to}.csv`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

  const totals = summary.data?.totals;
  const filtered = filters.alertKind !== 'ALL' || filters.review !== 'ALL';
  const nothing = !!totals && totals.total === 0 && !filtered;

  return (
    <>
      <ErrorAlert error={summary.error} />
      <ErrorAlert error={downloadError} />
      {enabled && summary.isPending && <Loading label="Özet yükleniyor" rows={1} />}
      {totals && <Tiles t={totals} />}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <TextField select label="İşlem türü" value={filters.alertKind} onChange={(e) => update({ alertKind: e.target.value as AlertKindFilter })} sx={{ minWidth: 220 }}>
          {ALERT_KINDS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label="İnceleme durumu" value={filters.review} onChange={(e) => update({ review: e.target.value as ReviewFilter })} sx={{ minWidth: 220 }}>
          {REVIEW_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setRulesOpen(true)}>
          Kurallar
        </Button>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={!enabled || downloading || nothing}>
          CSV indir
        </Button>
      </Stack>

      {nothing ? (
        <EmptyState
          title="Bu aralıkta şüpheli işlem yok"
          text="İptal edilen, kapandıktan sonra iptal edilen, iade edilen ve yüksek indirim yapılan fişler şubenin kurallarına göre burada listelenir."
          action={
            <Button variant="outlined" onClick={() => setRulesOpen(true)}>
              Kuralları gör
            </Button>
          }
        />
      ) : (
        <>
          <ErrorAlert error={list.error} />
          {enabled && list.isPending && <Loading label="Şüpheli işlemler yükleniyor" />}
          {list.data && (
            <AlertTable
              rows={list.data.rows}
              total={list.data.total}
              page={filters.page}
              stale={list.isPlaceholderData}
              onPage={(page) => update({ page })}
              onOpen={(id) => update({ saleId: id })}
              onReview={setReviewing}
            />
          )}
          {summary.data && (summary.data.staff.length > 0 || summary.data.branches.length > 0) && (
            <Grid container spacing={2} sx={{ mt: 0.5 }}>
              <Grid size={{ xs: 12, lg: 6 }}>
                <Breakdown
                  title="Personele göre"
                  subtitle="Fişin personeli kasadan geldiyse. Ada dokununca yalnızca o kişinin fişleri listelenir."
                  first="Personel"
                  rows={summary.data.staff.map((r) => ({
                    ...r,
                    key: r.membershipId ?? `ad:${r.name ?? ''}`,
                    name: r.name ?? 'Belirtilmemiş',
                    onPick: r.membershipId && r.membershipId !== filters.staffId ? () => update({ staffId: r.membershipId! }) : undefined,
                  }))}
                />
              </Grid>
              <Grid size={{ xs: 12, lg: 6 }}>
                <Breakdown
                  title="Şubeye göre"
                  subtitle="Ada dokununca yalnızca o şube gösterilir."
                  first="Şube"
                  rows={summary.data.branches.map((r) => ({
                    ...r,
                    key: r.branchId,
                    name: r.branchName,
                    onPick: r.branchId !== filters.branchId ? () => update({ branchId: r.branchId }) : undefined,
                  }))}
                />
              </Grid>
            </Grid>
          )}
        </>
      )}

      {rulesOpen && <AlertRulesDialog initialBranchId={filters.branchId} onClose={() => setRulesOpen(false)} />}
      {reviewing && (
        <ReviewDialog
          row={reviewing}
          canReview={!reviewing.staffMembershipId || reviewing.staffMembershipId !== membershipId}
          onClose={() => setReviewing(null)}
          onOpenDetail={() => {
            const id = reviewing.id;
            setReviewing(null);
            update({ saleId: id });
          }}
        />
      )}
    </>
  );
}

function Tiles({ t }: { t: SaleAlertCounts }) {
  const money = (n: number, total: number, what = '') => (n ? `${what}${fmtMoney(total)}` : 'yok');
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Şüpheli işlem" value={count(t.total)} note={t.total ? `${count(t.pending)} inceleme bekliyor` : 'bu aralıkta yok'} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="İptal" value={count(t.cancelledCount)} note={money(t.cancelledCount, t.cancelledTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Kapandıktan sonra iptal" value={count(t.lateCancelledCount)} note={money(t.lateCancelledCount, t.lateCancelledTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="İade" value={count(t.returnCount)} note={money(t.returnCount, t.returnTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Yüksek indirim" value={count(t.discountCount)} note={money(t.discountCount, t.discountTotal, 'indirim ')} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="İnceleme bekleyen" value={count(t.pending)} trend={t.pending ? 'bad' : 'neutral'} note={t.total ? `${count(t.total)} işlemden` : undefined} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Sorun yok" value={count(t.ok)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label="Sorunlu" value={count(t.issue)} note={t.issue ? 'yönetici sorunlu işaretledi' : undefined} />
      </Grid>
    </Grid>
  );
}

function Pager({ total, page, onPage }: { total: number; page: number; onPage(p: number): void }) {
  if (total <= PAGE_SIZE) return null;
  return (
    <TablePagination
      component="div"
      count={total}
      page={Math.min(page, Math.max(0, Math.ceil(total / PAGE_SIZE) - 1))}
      rowsPerPage={PAGE_SIZE}
      rowsPerPageOptions={[PAGE_SIZE]}
      onPageChange={(_, p) => onPage(p)}
      labelDisplayedRows={({ from, to, count: n }) => `${from}–${to} / ${n}`}
      slotProps={{ actions: { previousButton: { 'aria-label': 'Önceki sayfa' }, nextButton: { 'aria-label': 'Sonraki sayfa' } } }}
    />
  );
}
export { Pager as ReceiptPager };

function AlertTable(props: { rows: SaleAlertRow[]; total: number; page: number; stale: boolean; onPage(p: number): void; onOpen(id: string): void; onReview(row: SaleAlertRow): void }) {
  if (props.rows.length === 0) {
    return <EmptyState title="Bu süzgeçlere uyan şüpheli işlem yok" text="İşlem türünü ya da inceleme durumunu değiştirerek tekrar bakabilirsiniz." />;
  }
  return (
    <Card sx={{ opacity: props.stale ? 0.6 : 1 }}>
      <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1.5 }}>
        {count(props.total)} şüpheli işlem, yeniden eskiye
      </Typography>
      <TableContainer>
        <Table size="small" aria-label="Şüpheli işlemler">
          <TableHead>
            <TableRow>
              <TableCell>Fiş no</TableCell>
              <TableCell>Zaman</TableCell>
              <TableCell>Şube</TableCell>
              <TableCell>Personel</TableCell>
              <TableCell>Tür</TableCell>
              <TableCell align="right">Tutar</TableCell>
              <TableCell align="right">İndirim</TableCell>
              <TableCell>İnceleme</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {props.rows.map((r) => {
              const kind = suspiciousBadge(r.kind);
              const review = reviewBadge(r.review?.status);
              return (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Link component="button" type="button" onClick={() => props.onOpen(r.id)} aria-label={`Fiş ${receiptTitle(r)} ayrıntısı`} sx={{ fontWeight: 600, textAlign: 'left' }}>
                      {receiptTitle(r)}
                    </Link>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.soldAt)}</TableCell>
                  <TableCell>{r.branchName}</TableCell>
                  <TableCell>{r.staffName ?? '–'}</TableCell>
                  <TableCell>
                    <StatusBadge status={kind.status} label={kind.label} />
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtMoney(r.total)}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', ...numeric }}>
                    {r.discountTotal > 0 ? `${fmtMoney(r.discountTotal)} (${fmtPct(r.discountPct)})` : '–'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={review.status} label={review.label} />
                    {r.review && (
                      <Typography component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary', mt: 0.25, maxWidth: 260 }} noWrap title={r.review.note ?? undefined}>
                        {r.review.reviewerName ?? 'Bir yönetici'}
                        {r.review.note ? `: ${r.review.note}` : ''}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => props.onReview(r)} aria-label={`Fiş ${receiptTitle(r)}: ${r.review ? 'incelemeyi değiştir' : 'incele'}`}>
                      {r.review ? 'Değiştir' : 'İncele'}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Pager total={props.total} page={props.page} onPage={props.onPage} />
    </Card>
  );
}

const SHOWN = 6;

function Breakdown({ title, subtitle, first, rows }: { title: string; subtitle: string; first: string; rows: ({ key: string; name: string; onPick?: () => void } & SaleAlertCounts)[] }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <SectionCard title={title} subtitle={subtitle}>
      <TableContainer>
        <Table size="small" aria-label={title}>
          <TableHead>
            <TableRow>
              <TableCell>{first}</TableCell>
              <TableCell align="right">Toplam</TableCell>
              <TableCell align="right">İptal</TableCell>
              <TableCell align="right">Sonradan iptal</TableCell>
              <TableCell align="right">İade</TableCell>
              <TableCell align="right">Yüksek indirim</TableCell>
              <TableCell align="right">Bekleyen</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.key}>
                <TableCell>
                  {r.onPick ? (
                    <Link component="button" type="button" onClick={r.onPick} sx={{ textAlign: 'left' }}>
                      {r.name}
                    </Link>
                  ) : (
                    r.name
                  )}
                </TableCell>
                {[r.total, r.cancelledCount, r.lateCancelledCount, r.returnCount, r.discountCount, r.pending].map((n, i) => (
                  <TableCell key={i} align="right" sx={{ fontWeight: i === 0 ? 600 : 400, ...numeric }}>
                    {count(n)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {rows.length > SHOWN && (
        <Button size="small" onClick={() => setAll((v) => !v)} sx={{ mt: 1 }}>
          {all ? 'Daha az göster' : `${rows.length - SHOWN} satır daha göster`}
        </Button>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Şube kuralları
// ---------------------------------------------------------------------------

function RuleGroup({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <Box>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {text}
      </Typography>
      {children}
    </Box>
  );
}

/**
 * Şubenin şüpheli işlem kuralları: hangi tür sayılsın, eşikler, bildirim.
 * Değiştirmek SALES_MANAGE ister; öbürleri kuralları yalnızca görür.
 */
export function AlertRulesDialog({ initialBranchId, onClose }: { initialBranchId: string; onClose(): void }) {
  const settings = useSaleAlertSettings();
  const [branchId, setBranchId] = useState(initialBranchId);
  const [form, setForm] = useState<RulesForm | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof RulesForm, string>>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const branches = settings.data?.branches ?? [];
  const current: SaleAlertBranchSettings | undefined = branches.find((b) => b.branchId === branchId) ?? branches[0];
  const save = useAccountMutation<{ id: string; body: RulesBody }>((api, v) => api.put(`/sales-alerts/settings/${v.id}`, v.body), SALE_RULES_INVALIDATE);
  const reset = useAccountMutation<string>((api, id) => api.delete(`/sales-alerts/settings/${id}`), SALE_RULES_INVALIDATE);

  // Şube değişince ya da kayıt sonrası sunucudaki kurallar forma yazılır.
  const stamp = current ? `${current.branchId}:${current.updatedAt ?? ''}:${current.custom}` : '';
  useEffect(() => {
    if (!current) return;
    setForm(rulesToForm(current.rules));
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const readOnly = !current?.canManage;
  const busy = save.isPending || reset.isPending;
  const multiBusiness = new Set(branches.map((b) => b.businessId)).size > 1;
  const set = (patch: Partial<RulesForm>) => {
    setSaved(null);
    setForm((f) => (f ? { ...f, ...patch } : f));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!current || !form || readOnly) return;
    const out = rulesFormToBody(form);
    setErrors(out.errors);
    if (!out.body) return;
    save.mutate({ id: current.branchId, body: out.body }, { onSuccess: () => setSaved('Kurallar kaydedildi.') });
  }

  const amountField = (key: 'cancelMinTotal' | 'returnMinTotal' | 'discountMinTotal', label: string, disabled: boolean) => (
    <TextField
      label={label}
      value={form?.[key] ?? ''}
      onChange={(e) => set({ [key]: e.target.value })}
      disabled={readOnly || disabled}
      error={!!errors[key]}
      helperText={errors[key] ?? 'Boş: tutar sınırı yok'}
      slotProps={{ input: { endAdornment: <InputAdornment position="end">TL</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
      sx={{ maxWidth: 240 }}
    />
  );

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="rules-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="rules-title">Şüpheli işlem kuralları</DialogTitle>
        <DialogContent>
          <ErrorAlert error={settings.error} />
          <ErrorAlert error={save.error ?? reset.error} />
          {settings.isPending && <Loading label="Kurallar yükleniyor" />}
          {settings.data && branches.length === 0 && <Alert severity="info">Kuralını görebileceğiniz şube yok.</Alert>}
          {current && form && (
            <Stack spacing={2.5} sx={{ pt: 1 }}>
              <TextField
                select
                label="Şube"
                value={current.branchId}
                onChange={(e) => {
                  setSaved(null);
                  setBranchId(e.target.value);
                }}
                fullWidth
              >
                {branches.map((b) => (
                  <MenuItem key={b.branchId} value={b.branchId}>
                    {multiBusiness ? `${b.businessName} · ${b.branchName}` : b.branchName}
                    {b.custom ? ' (özel kural)' : ''}
                  </MenuItem>
                ))}
              </TextField>
              <Typography variant="body2" color="text.secondary">
                {current.custom
                  ? `Bu şubeye özel kurallar geçerli${current.updatedAt ? ` (son değişiklik ${fmtDate(current.updatedAt.slice(0, 10))})` : ''}.`
                  : 'Bu şube varsayılan kuralları kullanıyor.'}{' '}
                Kural değişince geçmiş fişler de yeni kurala göre listelenir.
              </Typography>
              {readOnly && <Alert severity="info">Kuralları görebilirsiniz; değiştirmek için bu şubede satış yönetimi yetkisi gerekir.</Alert>}
              {saved && <Alert severity="success">{saved}</Alert>}

              <RuleGroup title="İptal" text="İptal edilen fişler ve kasada kapandıktan sonra iptal edilenler.">
                <FormControlLabel
                  control={<Switch checked={form.cancelEnabled} onChange={(e) => set({ cancelEnabled: e.target.checked })} disabled={readOnly} />}
                  label="İptalleri şüpheli işlem say"
                />
                <Box sx={{ mt: 1 }}>{amountField('cancelMinTotal', 'En az fiş tutarı', !form.cancelEnabled)}</Box>
              </RuleGroup>
              <Divider />
              <RuleGroup title="İade" text="İade fişleri.">
                <FormControlLabel
                  control={<Switch checked={form.returnEnabled} onChange={(e) => set({ returnEnabled: e.target.checked })} disabled={readOnly} />}
                  label="İadeleri şüpheli işlem say"
                />
                <Box sx={{ mt: 1 }}>{amountField('returnMinTotal', 'En az iade tutarı', !form.returnEnabled)}</Box>
              </RuleGroup>
              <Divider />
              <RuleGroup title="Yüksek indirim" text="İndirim, fişin indirimsiz tutarının belirlediğiniz yüzdesine ulaşınca.">
                <FormControlLabel
                  control={<Switch checked={form.discountEnabled} onChange={(e) => set({ discountEnabled: e.target.checked })} disabled={readOnly} />}
                  label="Yüksek indirimi şüpheli işlem say"
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
                  <TextField
                    label="İndirim oranı en az"
                    value={form.discountMinPct}
                    onChange={(e) => set({ discountMinPct: e.target.value })}
                    disabled={readOnly || !form.discountEnabled}
                    error={!!errors.discountMinPct}
                    helperText={errors.discountMinPct ?? '1 ile 100 arası'}
                    slotProps={{ input: { endAdornment: <InputAdornment position="end">%</InputAdornment> }, htmlInput: { inputMode: 'numeric' } }}
                    sx={{ maxWidth: 240 }}
                  />
                  {amountField('discountMinTotal', 'En az indirim tutarı', !form.discountEnabled)}
                </Stack>
              </RuleGroup>
              <Divider />
              <RuleGroup title="Bildirim" text="Kasadan veri gelirken şüpheli işlem olursa şubeyi gören yöneticilere bildirim gider. Dosyadan içe aktarılan geçmiş fişler bildirim üretmez.">
                <FormControlLabel
                  control={<Switch checked={form.notifyEnabled} onChange={(e) => set({ notifyEnabled: e.target.checked })} disabled={readOnly} />}
                  label="Şüpheli işlemde bildirim gönder"
                />
              </RuleGroup>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {current && !readOnly && current.custom && (
            <Button
              color="inherit"
              disabled={busy}
              onClick={() => reset.mutate(current.branchId, { onSuccess: () => setSaved('Şube varsayılan kurallara döndü.') })}
              sx={{ mr: 'auto' }}
            >
              Varsayılana döndür
            </Button>
          )}
          <Button onClick={onClose}>{readOnly ? 'Kapat' : 'Vazgeç'}</Button>
          {!readOnly && (
            <Button type="submit" variant="contained" disabled={busy || !form}>
              Kaydet
            </Button>
          )}
        </DialogActions>
      </Box>
    </Dialog>
  );
}
