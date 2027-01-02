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
  ButtonGroup,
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
import { FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from 'react';

import type { SaleAlertBranchSettings, SaleAlertCounts, SaleAlertRow, SaleAlertSummary } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { isMixedCurrency, MixedCurrencyNotice } from '../../components/MixedCurrencyNotice';
import { FilterRow, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../lib/format';
import { SALE_RULES_INVALIDATE, useAccountMutation, useBusinesses, useSaleAlerts, useSaleAlertSettings } from '../../lib/queries';
import {
  ALERT_KINDS,
  ALERT_VIEWS,
  alertExportPath,
  alertsPath,
  type AlertKindFilter,
  type AmountKey,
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
import { supportsOddReceipts, supportsTreatAlerts, unreachableBranches, useAlertRecipients } from '../../lib/saleDeviations';
import { AlertRecipientsField, type RecipientDraft } from './AlertRecipientsField';
import { ReviewDialog } from './ReceiptDetail';
import { OddReceipts } from './OddReceipts';
import { StaffDeviations } from './StaffDeviations';
import { t as translate } from '../../i18n';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const count = (n: number) => fmtNumber(n, 3);

type Update = (patch: Partial<ReceiptFilters>) => void;

// İndirme sürerken hesap veya filtre değişirse geç gelen dosyayı kaydetme.
export function useReceiptExportScope(enabled: boolean, scope = '') {
  const active = useMemo(() => ({ current: false }), [scope, enabled]);
  useLayoutEffect(() => {
    active.current = enabled;
    return () => { active.current = false; };
  }, [active, enabled]);
  return active;
}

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
  const settings = useSaleAlertSettings(enabled);
  const treats = supportsTreatAlerts(settings.data);
  const deviation = treats && filters.alertView === 'deviation';
  const oddities = supportsOddReceipts(settings.data);
  const odd = oddities && filters.alertView === 'odd';
  const list = useSaleAlerts(alertsPath(filters), enabled && !deviation && !odd);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [reviewing, setReviewing] = useState<SaleAlertRow | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState(false);

  // Özet veya dosya karma para biriminde reddedilir. Tekil fişler
  // yine de açılabilir, her tutar kendi kayıtlı para birimiyle gösterilir.
  const mixedError = [summary.error, list.error, downloadError].find(isMixedCurrency);
  const currencies = [
    !summary.isPlaceholderData && summary.data?.currencies,
    !list.isPlaceholderData && list.data?.currencies,
  ].find((codes): codes is string[] => !!codes && codes.length > 1);
  const mixed = !!mixedError || !!currencies;
  const data = enabled && !mixed && !summary.error && !summary.isPlaceholderData ? summary.data : undefined;
  const totals = data?.totals;
  const filtered = filters.alertKind !== 'ALL' || filters.review !== 'ALL';
  const nothing = !!totals && totals.total === 0 && !filtered;
  const available = !!data && !!list.data && !list.error && !list.isPlaceholderData && !nothing;
  const active = useReceiptExportScope(available, alertExportPath(filters, 'suspicious'));
  const exportDisabled = !available || downloading;

  async function downloadCsv() {
    if (exportDisabled) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(alertExportPath(filters, 'suspicious'), `supheli-islemler_${filters.from}_${filters.to}.csv`);
      if (active.current) saveBlob(out.blob, out.filename);
    } catch (e) {
      if (active.current) setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

  const inScope = (settings.data?.branches ?? []).filter((b) => (filters.branchId ? b.branchId === filters.branchId : !filters.businessId || b.businessId === filters.businessId));
  const silent = unreachableBranches(inScope);
  const extras: Extras = {
    treat: treats && (!!totals?.treatCount || inScope.some((b) => b.rules.treatEnabled)),
    unpaid: treats && (!!totals?.unpaidCount || inScope.some((b) => b.rules.unpaidEnabled)),
  };
  const kinds = ALERT_KINDS.filter((o) => treats || o.value === filters.alertKind || (o.value !== 'TREAT' && o.value !== 'UNPAID'));
  const top = treats && (
    <>
      <ButtonGroup aria-label={translate('Görünüm')} sx={{ mb: 2, '& .MuiButton-root': { minHeight: 44 } }}>
        {ALERT_VIEWS.filter((v) => v.value !== 'odd' || oddities).map((v) => (
          <Button key={v.value} variant={filters.alertView === v.value ? 'contained' : 'outlined'} aria-pressed={filters.alertView === v.value} onClick={() => update({ alertView: v.value })}>
            {translate(v.label)}
          </Button>
        ))}
      </ButtonGroup>
      {silent.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => setRulesOpen(true)}>{translate('Kurallar')}</Button>}>
          {translate('Şüpheli işlem bildirimi kimseye gitmiyor: {subeler}. Seçilen kişiler bu şubenin satışlarını artık göremiyor.', { subeler: silent.map((b) => b.branchName).join(', ') })}
        </Alert>
      )}
    </>
  );
  const rulesDialog = rulesOpen && <AlertRulesDialog initialBranchId={filters.branchId || silent[0]?.branchId || ''} onClose={() => setRulesOpen(false)} />;

  if (deviation || odd) {
    return (
      <>
        {top}
        {odd ? <OddReceipts filters={filters} update={update} enabled={enabled} membershipId={membershipId} /> : <StaffDeviations filters={filters} update={update} enabled={enabled} />}
        {rulesDialog}
      </>
    );
  }

  return (
    <>
      {top}
      {enabled && mixed && <MixedCurrencyNotice error={mixedError} currencies={currencies} />}
      {!isMixedCurrency(summary.error) && <ErrorAlert error={summary.error} />}
      {!isMixedCurrency(downloadError) && <ErrorAlert error={downloadError} />}
      {enabled && summary.isPending && <Loading label={translate('Özet yükleniyor')} rows={1} />}
      {totals && <Tiles t={totals} currency={data?.currency} extras={extras} />}

      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <TextField select label={translate('İşlem türü')} value={filters.alertKind} onChange={(e) => update({ alertKind: e.target.value as AlertKindFilter })} sx={{ minWidth: 220 }}>
          {kinds.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select label={translate('İnceleme durumu')} value={filters.review} onChange={(e) => update({ review: e.target.value as ReviewFilter })} sx={{ minWidth: 220 }}>
          {REVIEW_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button variant="outlined" startIcon={<TuneIcon />} onClick={() => setRulesOpen(true)}>
          {translate('Kurallar')}
        </Button>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void downloadCsv()} disabled={exportDisabled}>
          {translate('CSV indir')}
        </Button>
      </FilterRow>

      {nothing ? (
        <EmptyState
          title={translate('Bu aralıkta şüpheli işlem yok')}
          text={translate('İptal edilen, kapandıktan sonra iptal edilen, iade edilen ve yüksek indirim yapılan fişler şubenin kurallarına göre burada listelenir.')}
          action={
            <Button variant="outlined" onClick={() => setRulesOpen(true)}>
              {translate('Kuralları gör')}
            </Button>
          }
        />
      ) : (
        <>
          {!isMixedCurrency(list.error) && <ErrorAlert error={list.error} />}
          {enabled && list.isPending && <Loading label={translate('Şüpheli işlemler yükleniyor')} />}
          {enabled && !list.error && list.data && (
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
          {data && (data.staff.length > 0 || data.branches.length > 0) && (
            <Grid container spacing={2} sx={{ mt: 0.5 }}>
              <Grid size={{ xs: 12, lg: 6 }}>
                <Breakdown
                  extras={extras}
                  title={translate('Personele göre')}
                  subtitle={translate('Fişin personeli kasadan geldiyse. Ada dokununca yalnızca o kişinin fişleri listelenir.')}
                  first={translate('Personel')}
                  rows={data.staff.map((r) => ({
                    ...r,
                    key: r.membershipId ?? `ad:${r.name ?? ''}`,
                    name: r.name ?? translate('Belirtilmemiş'),
                    onPick: r.membershipId && r.membershipId !== filters.staffId ? () => update({ staffId: r.membershipId! }) : undefined,
                  }))}
                />
              </Grid>
              <Grid size={{ xs: 12, lg: 6 }}>
                <Breakdown
                  extras={extras}
                  title={translate('Şubeye göre')}
                  subtitle={translate('Ada dokununca yalnızca o şube gösterilir.')}
                  first={translate('Şube')}
                  rows={data.branches.map((r) => ({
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

      {rulesDialog}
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

/** İkram ve ödenmez yalnız kuralı açık ya da kaydı varsa gösterilir. */
interface Extras {
  treat: boolean;
  unpaid: boolean;
}

function Tiles({ t, currency, extras }: { t: SaleAlertCounts; currency?: string | null; extras: Extras }) {
  const money = (n: number, total: number) => (n ? fmtMoney(total, currency) : translate('yok'));
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Şüpheli işlem')} value={count(t.total)} note={t.total ? translate('{n} inceleme bekliyor', { n: count(t.pending) }) : translate('bu aralıkta yok')} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('İptal|sayı')} value={count(t.cancelledCount)} note={money(t.cancelledCount, t.cancelledTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Kapandıktan sonra iptal')} value={count(t.lateCancelledCount)} note={money(t.lateCancelledCount, t.lateCancelledTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('İade')} value={count(t.returnCount)} note={money(t.returnCount, t.returnTotal)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Yüksek indirim')} value={count(t.discountCount)} note={t.discountCount ? translate('indirim {tutar}', { tutar: fmtMoney(t.discountTotal, currency) }) : translate('yok')} />
      </Grid>
      {extras.treat && (
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('İkram')} value={count(t.treatCount ?? 0)} note={money(t.treatCount ?? 0, t.treatTotal ?? 0)} />
        </Grid>
      )}
      {extras.unpaid && (
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Ödenmez')} value={count(t.unpaidCount ?? 0)} note={money(t.unpaidCount ?? 0, t.unpaidTotal ?? 0)} />
        </Grid>
      )}
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('İnceleme bekleyen')} value={count(t.pending)} trend={t.pending ? 'bad' : 'neutral'} note={t.total ? translate('{count} işlemden', { count: count(t.total) }) : undefined} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Sorun yok')} value={count(t.ok)} />
      </Grid>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile label={translate('Sorunlu')} value={count(t.issue)} note={t.issue ? translate('yönetici sorunlu işaretledi') : undefined} />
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
      slotProps={{ actions: { previousButton: { 'aria-label': translate('Önceki sayfa') }, nextButton: { 'aria-label': translate('Sonraki sayfa') } } }}
    />
  );
}
export { Pager as ReceiptPager };

function AlertTable(props: { rows: SaleAlertRow[]; total: number; page: number; stale: boolean; onPage(p: number): void; onOpen(id: string): void; onReview(row: SaleAlertRow): void }) {
  if (props.rows.length === 0) {
    return <EmptyState title={translate('Bu süzgeçlere uyan şüpheli işlem yok')} text={translate('İşlem türünü ya da inceleme durumunu değiştirerek tekrar bakabilirsiniz.')} />;
  }
  return (
    <Card sx={{ opacity: props.stale ? 0.6 : 1 }}>
      <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1.5 }}>
        {translate('{n} şüpheli işlem, yeniden eskiye', { n: count(props.total) })}
      </Typography>
      <TableContainer>
        <Table size="small" aria-label={translate('Şüpheli işlemler')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Fiş no')}</TableCell>
              <TableCell>{translate('Zaman')}</TableCell>
              <TableCell>{translate('Şube')}</TableCell>
              <TableCell>{translate('Personel')}</TableCell>
              <TableCell>{translate('Tür')}</TableCell>
              <TableCell align="right">{translate('Tutar')}</TableCell>
              <TableCell align="right">{translate('İndirim')}</TableCell>
              <TableCell>{translate('İnceleme')}</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {props.rows.map((r) => {
              const badges = (r.kinds?.length ? r.kinds : [r.kind]).map(suspiciousBadge);
              const review = reviewBadge(r.review?.status);
              return (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Link component="button" type="button" onClick={() => props.onOpen(r.id)} aria-label={translate('Fiş {fis} ayrıntısı', { fis: receiptTitle(r) })} sx={{ fontWeight: 600, textAlign: 'left' }}>
                      {receiptTitle(r)}
                    </Link>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.soldAt)}</TableCell>
                  <TableCell>{r.branchName}</TableCell>
                  <TableCell>{r.staffName ?? '–'}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                      {badges.map((b) => (
                        <StatusBadge key={b.key} status={b.status} label={b.label} />
                      ))}
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    {fmtMoney(r.total, r.currency)}
                    {([[r.treatValue, translate('ikram {tutar}', { tutar: fmtMoney(r.treatValue ?? 0, r.currency) })], [r.unpaidValue, translate('ödenmez {tutar}', { tutar: fmtMoney(r.unpaidValue ?? 0, r.currency) })]] as const).map(
                      ([value, text], i) =>
                        !!value && (
                          <Typography key={i} component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary', whiteSpace: 'nowrap' }}>
                            {text}
                          </Typography>
                        ),
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', ...numeric }}>
                    {r.discountTotal > 0 ? `${fmtMoney(r.discountTotal, r.currency)} (${fmtPct(r.discountPct)})` : '–'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={review.status} label={translate(review.label)} />
                    {r.review && (
                      <Typography component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary', mt: 0.25, maxWidth: 260 }} noWrap title={r.review.note ?? undefined}>
                        {r.review.reviewerName ?? translate('Bir yönetici')}
                        {r.review.note ? `: ${r.review.note}` : ''}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => props.onReview(r)} aria-label={(r.review ? translate('Fiş {fis}: incelemeyi değiştir', { fis: receiptTitle(r) }) : translate('Fiş {fis}: incele', { fis: receiptTitle(r) }))}>
                      {r.review ? translate('Değiştir') : translate('İncele')}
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

function Breakdown({ title, subtitle, first, rows, extras }: { extras: Extras; title: string; subtitle: string; first: string; rows: ({ key: string; name: string; onPick?: () => void } & SaleAlertCounts)[] }) {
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
              <TableCell align="right">{translate('Toplam')}</TableCell>
              <TableCell align="right">{translate('İptal|sayı')}</TableCell>
              <TableCell align="right">{translate('Sonradan iptal')}</TableCell>
              <TableCell align="right">{translate('İade')}</TableCell>
              <TableCell align="right">{translate('Yüksek indirim')}</TableCell>
              {extras.treat && <TableCell align="right">{translate('İkram')}</TableCell>}
              {extras.unpaid && <TableCell align="right">{translate('Ödenmez')}</TableCell>}
              <TableCell align="right">{translate('Bekleyen')}</TableCell>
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
                {[r.total, r.cancelledCount, r.lateCancelledCount, r.returnCount, r.discountCount, ...(extras.treat ? [r.treatCount ?? 0] : []), ...(extras.unpaid ? [r.unpaidCount ?? 0] : []), r.pending].map((n, i) => (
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
          {all ? translate('Daha az göster') : translate('{n} satır daha göster', { n: rows.length - SHOWN })}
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
  const businesses = useBusinesses();
  const [branchId, setBranchId] = useState(initialBranchId);
  const [form, setForm] = useState<RulesForm | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof RulesForm, string>>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [recipientDraft, setRecipientDraft] = useState<RecipientDraft | null>(null);
  const branches = settings.data?.branches ?? [];
  const current: SaleAlertBranchSettings | undefined = branches.find((b) => b.branchId === branchId) ?? branches[0];
  const currency = businesses.data?.find((b) => b.id === current?.businessId)?.currency;
  const treats = supportsTreatAlerts(settings.data);
  const recipients = useAlertRecipients(current?.branchId, treats && !!current?.canManage);
  const save = useAccountMutation<{ id: string; body: RulesBody }>((api, v) => api.put(`/sales-alerts/settings/${v.id}`, v.body), SALE_RULES_INVALIDATE);
  const reset = useAccountMutation<string>((api, id) => api.delete(`/sales-alerts/settings/${id}`), SALE_RULES_INVALIDATE);

  // Şube değişince ya da kayıt sonrası sunucudaki kurallar forma yazılır.
  const stamp = current ? `${current.branchId}:${current.updatedAt ?? ''}:${current.custom}` : '';
  const recipientError = recipientDraft?.mode === 'people' && recipientDraft.ids.length === 0;
  useEffect(() => {
    if (!current) return;
    setForm(rulesToForm(current.rules));
    setErrors({});
    setRecipientDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const readOnly = !current?.canManage;
  const busy = save.isPending || reset.isPending;
  const multiBusiness = new Set(branches.map((b) => b.businessId)).size > 1;
  const set = (patch: Partial<RulesForm>) => {
    setSaved(null);
    setErrors((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !(key in patch))));
    setForm((f) => (f ? { ...f, ...patch } : f));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!current || !form || readOnly) return;
    const out = rulesFormToBody(form);
    setErrors(out.errors);
    if (!out.body || (recipientError && form.notifyEnabled)) return;
    const notifyMemberIds = recipientDraft && !recipientError ? { notifyMemberIds: recipientDraft.mode === 'everyone' ? [] : recipientDraft.ids } : {};
    save.mutate(
      { id: current.branchId, body: { ...out.body, ...notifyMemberIds } },
      {
        onSuccess: () => {
          setRecipientDraft(null);
          setSaved(translate('Kurallar kaydedildi.'));
        },
      },
    );
  }

  const amountField = (key: AmountKey, label: string, disabled: boolean) => (
    <TextField
      label={label}
      value={form?.[key] ?? ''}
      onChange={(e) => set({ [key]: e.target.value })}
      disabled={readOnly || disabled}
      error={!!errors[key]}
      helperText={errors[key] ?? translate('Boş: tutar sınırı yok')}
      slotProps={{ input: { endAdornment: <InputAdornment position="end">{currency && currency !== 'TRY' ? currency : translate('TL')}</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
      sx={{ maxWidth: 240 }}
    />
  );

  return (
    <Dialog open onClose={save.isPending || reset.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="rules-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="rules-title">{translate('Şüpheli işlem kuralları')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={settings.error} />
          <ErrorAlert error={save.error ?? reset.error} />
          {settings.isPending && <Loading label={translate('Kurallar yükleniyor')} />}
          {settings.data && branches.length === 0 && <Alert severity="info">{translate('Kuralını görebileceğiniz şube yok.')}</Alert>}
          {current && form && (
            <Stack spacing={2.5} sx={{ pt: 1 }}>
              <TextField
                select
                label={translate('Şube')}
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
                    {b.custom ? ' ' + translate('(özel kural)') : ''}
                  </MenuItem>
                ))}
              </TextField>
              <Typography variant="body2" color="text.secondary">
                {current.custom
                  ? (current.updatedAt ? translate('Bu şubeye özel kurallar geçerli (son değişiklik {tarih}).', { tarih: fmtDate(current.updatedAt.slice(0, 10)) }) : translate('Bu şubeye özel kurallar geçerli.'))
                  : translate('Bu şube varsayılan kuralları kullanıyor.')}{' '}
                {translate('Kural değişince geçmiş fişler de yeni kurala göre listelenir.')}
              </Typography>
              {readOnly && <Alert severity="info">{translate('Kuralları görebilirsiniz; değiştirmek için bu şubede satış yönetimi yetkisi gerekir.')}</Alert>}
              {saved && <Alert severity="success">{saved}</Alert>}

              <RuleGroup title={translate('İptal|sayı')} text={translate('İptal edilen fişler ve kasada kapandıktan sonra iptal edilenler.')}>
                <FormControlLabel
                  control={<Switch checked={form.cancelEnabled} onChange={(e) => set({ cancelEnabled: e.target.checked })} disabled={readOnly} />}
                  label={translate('İptalleri şüpheli işlem say')}
                />
                <Box sx={{ mt: 1 }}>{amountField('cancelMinTotal', translate('En az fiş tutarı'), !form.cancelEnabled)}</Box>
              </RuleGroup>
              <Divider />
              <RuleGroup title={translate('İade')} text={translate('İade fişleri.')}>
                <FormControlLabel
                  control={<Switch checked={form.returnEnabled} onChange={(e) => set({ returnEnabled: e.target.checked })} disabled={readOnly} />}
                  label={translate('İadeleri şüpheli işlem say')}
                />
                <Box sx={{ mt: 1 }}>{amountField('returnMinTotal', translate('En az iade tutarı'), !form.returnEnabled)}</Box>
              </RuleGroup>
              <Divider />
              <RuleGroup title={translate('Yüksek indirim')} text={translate('İndirim, fişin indirimsiz tutarının belirlediğiniz yüzdesine ulaşınca.')}>
                <FormControlLabel
                  control={<Switch checked={form.discountEnabled} onChange={(e) => set({ discountEnabled: e.target.checked })} disabled={readOnly} />}
                  label={translate('Yüksek indirimi şüpheli işlem say')}
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 1 }}>
                  <TextField
                    label={translate('İndirim oranı en az')}
                    value={form.discountMinPct}
                    onChange={(e) => set({ discountMinPct: e.target.value })}
                    disabled={readOnly || !form.discountEnabled}
                    error={!!errors.discountMinPct}
                    helperText={errors.discountMinPct ?? translate('1 ile 100 arası')}
                    slotProps={{ input: { endAdornment: <InputAdornment position="end">%</InputAdornment> }, htmlInput: { inputMode: 'numeric' } }}
                    sx={{ maxWidth: 240 }}
                  />
                  {amountField('discountMinTotal', translate('En az indirim tutarı'), !form.discountEnabled)}
                </Stack>
              </RuleGroup>
              <Divider />
              {form.treatEnabled !== undefined && (
                <>
                  <RuleGroup title={translate('İkram')} text={translate('Fişteki ikram edilen ürünlerin değeri belirlediğiniz tutara ulaşınca.')}>
                    <FormControlLabel
                      control={<Switch checked={form.treatEnabled} onChange={(e) => set({ treatEnabled: e.target.checked })} disabled={readOnly} />}
                      label={translate('İkramları şüpheli işlem say')}
                    />
                    <Box sx={{ mt: 1 }}>{amountField('treatMinTotal', translate('En az ikram tutarı'), !form.treatEnabled)}</Box>
                  </RuleGroup>
                  <Divider />
                  <RuleGroup title={translate('Ödenmez')} text={translate('Satış ekranında "Ödenmez" ile kapatılan adisyonlar. Başka bir kasa kullanıyorsanız ikram kuralını açın.')}>
                    <FormControlLabel
                      control={<Switch checked={!!form.unpaidEnabled} onChange={(e) => set({ unpaidEnabled: e.target.checked })} disabled={readOnly} />}
                      label={translate('Ödenmezleri şüpheli işlem say')}
                    />
                    <Box sx={{ mt: 1 }}>{amountField('unpaidMinTotal', translate('En az ödenmez tutarı'), !form.unpaidEnabled)}</Box>
                  </RuleGroup>
                  <Divider />
                </>
              )}
              <RuleGroup title={translate('Bildirim')} text={treats
                  ? translate('Kasadan veri gelirken şüpheli işlem olursa bildirim gider. Dosyadan içe aktarılan geçmiş fişler bildirim üretmez.')
                  : translate('Kasadan veri gelirken şüpheli işlem olursa şubeyi gören yöneticilere bildirim gider. Dosyadan içe aktarılan geçmiş fişler bildirim üretmez.')}>
                <FormControlLabel
                  control={<Switch checked={form.notifyEnabled} onChange={(e) => set({ notifyEnabled: e.target.checked })} disabled={readOnly} />}
                  label={translate('Şüpheli işlemde bildirim gönder')}
                />
                {treats && form.notifyEnabled && (
                  <AlertRecipientsField
                    branch={current}
                    query={recipients}
                    draft={recipientDraft}
                    onChange={(next) => {
                      setSaved(null);
                      setRecipientDraft(next);
                    }}
                  />
                )}
              </RuleGroup>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {current && !readOnly && current.custom && (
            <Button
              color="inherit"
              disabled={busy}
              onClick={() => reset.mutate(current.branchId, { onSuccess: () => setSaved(translate('Şube varsayılan kurallara döndü.')) })}
              sx={{ mr: 'auto' }}
            >
              {translate('Varsayılana döndür')}
            </Button>
          )}
          <Button onClick={onClose} disabled={save.isPending || reset.isPending}>{readOnly ? translate('Kapat') : translate('Vazgeç')}</Button>
          {!readOnly && (
            <Button type="submit" variant="contained" disabled={busy || !form}>
              {translate('Kaydet')}
            </Button>
          )}
        </DialogActions>
      </Box>
    </Dialog>
  );
}
