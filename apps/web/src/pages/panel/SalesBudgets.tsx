/**
 * Aylık ciro bütçesi (u-rapor-isletme). Şube × ay bütçe, gerçekleşen net
 * ciro, ilerleme yüzdesi, bu güne kadar beklenen ve ay sonu tahmini; yıl
 * görünümü ve geçen yılla kıyas. Bütçe şube şube girilir, geçen yılın
 * gerçekleşeninden büyüme oranıyla önerilebilir, Excel'e aktarılıp geri
 * yüklenebilir (önizlemeli). Görmek SALES_VIEW, girmek SALES_MANAGE
 * (sunucu her şubeyi ayrı denetler). Ay içinde gerçekleşen beklenenin eşik
 * yüzdesinin altına düşünce şubeye bir kez bildirim gider.
 */
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ErrorAlert, Loading } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { StatTile } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtMoney } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { readSheetFile, type Table as SheetTable } from '../../lib/sheet';
import { parseTl } from './WageDialog';
import { t as translate, tx, currentLocale, dateFormat } from '../../i18n';

export const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];
const SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']; // i18n-ignore: yalnız anahtar; görünen ad shortMonth()
const shortMonth = (i: number) => dateFormat({ month: 'short' }).format(new Date(2000, i, 1));

export type BudgetStatus = 'NONE' | 'FUTURE' | 'AHEAD' | 'ON_TRACK' | 'BEHIND' | 'MET' | 'MISSED';

export interface BudgetMonth {
  month: number;
  budget: number | null;
  actual: number;
  lastYear: number;
  progressPct: number | null;
  expectedPct: number | null;
  gap: number | null;
  forecast: number | null;
  status: BudgetStatus;
  alertedAt: string | null;
}

export interface BudgetBranch {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  canManage: boolean;
  today: string;
  alertThresholdPct: number;
  months: BudgetMonth[];
  year: { budget: number; actual: number; progressPct: number | null; lastYear: number; changeVsLastYear: number | null };
}

export interface BudgetOverview {
  year: number;
  canManage: boolean;
  branches: BudgetBranch[];
  totals: { month: number; budget: number; actual: number; lastYear: number; progressPct: number | null }[];
  total: { budget: number; actual: number; progressPct: number | null; behind: number };
}

export const STATUS: Record<BudgetStatus, { label: string; color: 'success' | 'error' | 'warning' | 'info' | 'default' }> = {
  NONE: { label: tx('Bütçe yok'), color: 'default' },
  FUTURE: { label: tx('Gelecek ay'), color: 'default' },
  AHEAD: { label: tx('Önde'), color: 'success' },
  ON_TRACK: { label: tx('Yolunda'), color: 'info' },
  BEHIND: { label: tx('Geride'), color: 'warning' },
  MET: { label: tx('Tuttu'), color: 'success' },
  MISSED: { label: tx('Tutmadı'), color: 'error' },
};

const pctText = (v: number | null) => (v === null ? '–' : `%${v.toLocaleString(currentLocale())}`);
const toInput = (kurus: number | null) => (kurus ? (kurus / 100).toLocaleString(currentLocale(), { maximumFractionDigits: 2 }) : '');

/** 12 TL girişini TL sayısına çevirir (boş: 0); geçersiz girişte null. */
export function parseBudgetInputs(values: string[]): number[] | null {
  const out: number[] = [];
  for (const v of values) {
    if (!v.trim() || v.trim() === '0') {
      out.push(0);
      continue;
    }
    const tl = parseTl(v);
    if (tl === null || tl > 20_000_000) return null;
    out.push(tl);
  }
  return out;
}

/** Geçen yılın gerçekleşenine büyüme oranı: 100 TL'ye yuvarlı TL girişleri; geçen yıl satış yoksa boş. */
export function suggestInputs(lastYear: number[], growthPct: number): string[] {
  return lastYear.map((k) => (k > 0 ? toInput(Math.round((k * (1 + growthPct / 100)) / 10_000) * 10_000) : ''));
}

function MonthCell({ m }: { m: BudgetMonth }) {
  if (m.budget === null) {
    return (
      <Typography variant="body2" color="text.secondary">
        {m.actual ? fmtMoney(m.actual) : '–'}
      </Typography>
    );
  }
  const s = STATUS[m.status];
  const tip = [
    translate('Bütçe {fmtMoney}', { fmtMoney: fmtMoney(m.budget) }),
    translate('Gerçekleşen {fmtMoney} ({pctText})', { fmtMoney: fmtMoney(m.actual), pctText: pctText(m.progressPct) }),
    m.expectedPct !== null && m.status !== 'MET' && m.status !== 'MISSED' && m.status !== 'FUTURE' ? translate('Bu güne kadar beklenen {pctText}', { pctText: pctText(m.expectedPct) }) : null,
    m.forecast !== null ? translate('Bu hızla ay sonu {fmtMoney}', { fmtMoney: fmtMoney(m.forecast) }) : null,
    m.lastYear ? translate('Geçen yıl {fmtMoney}', { fmtMoney: fmtMoney(m.lastYear) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Tooltip title={tip}>
      <Stack spacing={0.25} alignItems="flex-end">
        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {pctText(m.progressPct)}
        </Typography>
        <Chip size="small" variant="outlined" color={s.color} label={translate(s.label)} />
      </Stack>
    </Tooltip>
  );
}

function BudgetDialog({ row, year, onClose }: { row: BudgetBranch; year: number; onClose(): void }) {
  const [values, setValues] = useState<string[]>(() => row.months.map((m) => toInput(m.budget)));
  const [threshold, setThreshold] = useState(String(row.alertThresholdPct));
  const [growth, setGrowth] = useState('10');
  const [formError, setFormError] = useState<string | null>(null);
  const hasLastYear = row.months.some((m) => m.lastYear > 0);
  const save = useAccountMutation<{ months: number[]; pct: number }>(
    (api, v) => api.put('/sales-targets/budgets', { year, alertThresholdPct: v.pct, rows: [{ branchId: row.branchId, months: v.months }] }),
    ['sales-budgets'],
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const months = parseBudgetInputs(values);
    if (!months) return setFormError(translate('Tutarları TL olarak girin (en çok 20 milyon TL, iki kuruş hanesi). Bütçe olmayan ayı boş bırakın.'));
    const pct = Number(threshold);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return setFormError(translate('Uyarı eşiği 1 ile 100 arasında olmalı.'));
    save.mutate({ months, pct }, { onSuccess: onClose });
  }

  const total = (parseBudgetInputs(values) ?? []).reduce((a, b) => a + b, 0);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>
        {translate('{sube}: {year} ciro bütçesi', { sube: row.branchName, year })}
      </DialogTitle>
      <DialogContent>
        <Box component="form" id="budget-form" onSubmit={submit} noValidate>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {translate('Her ay için KDV dahil net ciro bütçesini girin. Bütçe olmayan ayı boş bırakın.')}
          </Typography>
          {formError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {formError}
            </Alert>
          )}
          <ErrorAlert error={save.error} />
          {hasLastYear && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
              <TextField size="small" type="number" label={translate('Geçen yıla göre büyüme (%)')} value={growth} onChange={(e) => setGrowth(e.target.value)} sx={{ maxWidth: 220 }} />
              <Button size="small" onClick={() => setValues(suggestInputs(row.months.map((m) => m.lastYear), Number(growth) || 0))}>
                {translate('Geçen yıldan öner')}
              </Button>
            </Stack>
          )}
          <Grid container spacing={1.5}>
            {MONTHS.map((m, i) => (
              <Grid key={m} size={{ xs: 6, sm: 4, md: 3 }}>
                <TextField
                  label={translate('{ay} (TL)', { ay: translate(m) })}
                  value={values[i]}
                  onChange={(e) => setValues((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
                  helperText={row.months[i].lastYear ? translate('Geçen yıl {fmtMoney}', { fmtMoney: fmtMoney(row.months[i].lastYear) }) : ' '}
                  inputMode="decimal"
                  size="small"
                  fullWidth
                />
              </Grid>
            ))}
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mt: 1 }}>
            <Button size="small" onClick={() => setValues((a) => a.map(() => a[0]))} disabled={!values[0]}>
              {translate('Ocağı her aya yaz')}
            </Button>
            <Typography variant="body2" sx={{ flex: 1 }}>
              {translate('Yıl toplamı:')} <b>{fmtMoney(Math.round(total * 100))}</b>
            </Typography>
            <TextField
              size="small"
              type="number"
              label={translate('Sapma uyarısı eşiği (%)')}
              helperText={translate('Gerçekleşen, bu güne kadar beklenenin bu yüzdesinin altındaysa')}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              slotProps={{ htmlInput: { min: 1, max: 100 } }}
              sx={{ maxWidth: 280 }}
            />
          </Stack>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            {translate('Beklenen ilerleme, şubenin haftalık ciro hedefi varsa günlerin ağırlığıyla (ör. hafta sonu yoğun), yoksa geçen gün sayısıyla hesaplanır. Ayın ilk haftasından sonra şube geride kalırsa satışları görebilenlere ayda bir kez bildirim gider.')}
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button type="submit" form="budget-form" variant="contained" disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface ImportRow {
  row: number;
  branchId: string | null;
  branchName: string | null;
  status: 'NEW' | 'CHANGED' | 'SAME' | 'ERROR';
  error?: string;
  months?: (number | null)[];
  before?: (number | null)[];
}
interface ImportResult {
  applied: boolean;
  summary: { created: number; changed: number; same: number; errors: number };
  rows: ImportRow[];
}

const IMPORT_STATUS: Record<ImportRow['status'], { label: string; color: 'success' | 'info' | 'default' | 'error' }> = {
  NEW: { label: tx('Yeni'), color: 'success' },
  CHANGED: { label: tx('Değişecek'), color: 'info' },
  SAME: { label: tx('Aynı'), color: 'default' },
  ERROR: { label: tx('Hatalı'), color: 'error' },
};

/** "Oca 100.000 ₺ → 120.000 ₺" biçiminde değişen aylar. */
export function budgetChangeText(r: ImportRow): string {
  if (r.status === 'ERROR') return r.error ?? translate('Hatalı satır');
  if (!r.months) return '';
  const out = r.months
    .map((v, i) => {
      const b = r.before?.[i] ?? null;
      if (b === v) return null;
      return `${shortMonth(i)} ${b ? `${fmtMoney(b)} → ` : ''}${v ? fmtMoney(v) : translate('yok')}`;
    })
    .filter(Boolean);
  return out.length ? out.join(' · ') : translate('Değişiklik yok');
}

function BudgetTransfer({ year, canManage }: { year: number; canManage: boolean }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; table: SheetTable } | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult['summary'] | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const download = () =>
    run(async () => {
      const out = await api.download(`/sales-targets/budgets/export?year=${year}`, `ciro-butcesi-${year}.xlsx`);
      saveBlob(out.blob, out.filename);
    });
  const pick = (f: File) =>
    run(async () => {
      setDone(null);
      const table = await readSheetFile(f);
      setFile({ name: f.name, table });
      setPreview(await api.post<ImportResult>('/sales-targets/budgets/import', { year, rows: table, dryRun: true, fileName: f.name }));
    });
  const apply = () =>
    run(async () => {
      if (!file) return;
      const r = await api.post<ImportResult>('/sales-targets/budgets/import', { year, rows: file.table, fileName: file.name });
      setDone(r.summary);
      setPreview(null);
      setFile(null);
      await qc.invalidateQueries({ queryKey: ['sales-budgets'] });
    });

  const label = translate('Bütçe içe aktarma önizlemesi');
  return (
    <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        <Button size="small" startIcon={<DownloadIcon />} onClick={download} disabled={busy}>
          {translate('Excel\'e aktar')}
        </Button>
        {canManage && (
          <Button size="small" component="label" startIcon={<UploadFileIcon />} disabled={busy}>
            {translate('Excel\'den yükle')}
            <input
              hidden
              type="file"
              accept=".xlsx,.csv,.txt"
              aria-label={translate('Ciro bütçesi dosyası')}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void pick(f);
              }}
            />
          </Button>
        )}
      </Stack>
      <ErrorAlert error={error} />
      {done && (
        <Alert severity="success" onClose={() => setDone(null)} sx={{ mt: 1 }}>
          {translate('Bütçe güncellendi: {yeni} yeni, {degisen} değişen, {ayni} aynı şube.', { yeni: done.created, degisen: done.changed, ayni: done.same })}
        </Alert>
      )}
      {preview && file && (
        <Dialog open fullWidth maxWidth="md" onClose={() => setPreview(null)}>
          <DialogTitle>{translate('{year} ciro bütçesini içe aktar', { year })}</DialogTitle>
          <DialogContent>
            <Typography sx={{ mb: 1.5 }}>
              <b>{file.name}</b>: {translate('{yeni} yeni, {degisecek} değişecek, {ayni} aynı, {hatali} hatalı satır.', { yeni: preview.summary.created, degisecek: preview.summary.changed, ayni: preview.summary.same, hatali: preview.summary.errors })}
            </Typography>
            {preview.summary.errors > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                {translate('Hatalı satırlar düzeltilmeden hiçbir bütçe değişmez. Dosyayı düzeltip yeniden yükleyin.')}
              </Alert>
            )}
            <ResponsiveTable
              label={label}
              rows={preview.rows}
              rowKey={(r) => String(r.row)}
              card={(r) => ({
                title: r.branchName ?? translate('Satır {row}', { row: r.row }),
                badge: <Chip size="small" label={translate(IMPORT_STATUS[r.status].label)} color={IMPORT_STATUS[r.status].color} />,
                fields: [
                  { label: translate('Satır'), value: r.row },
                  { label: r.status === 'ERROR' ? translate('Hata') : translate('Değişiklik'), value: budgetChangeText(r) },
                ],
              })}
            >
              <Table size="small" aria-label={label}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Satır')}</TableCell>
                    <TableCell>{translate('Şube')}</TableCell>
                    <TableCell>{translate('Durum')}</TableCell>
                    <TableCell>{translate('Değişiklik')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow key={r.row}>
                      <TableCell>{r.row}</TableCell>
                      <TableCell>{r.branchName ?? '–'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={translate(IMPORT_STATUS[r.status].label)} color={IMPORT_STATUS[r.status].color} />
                      </TableCell>
                      <TableCell>{budgetChangeText(r)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ResponsiveTable>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPreview(null)}>{translate('Vazgeç')}</Button>
            <Button variant="contained" onClick={apply} disabled={busy || preview.summary.errors > 0 || preview.summary.created + preview.summary.changed === 0}>
              {translate('Uygula')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}

/** URL'deki `butceYili` (bildirim bağlantısı) ya da bu yıl. */
function initialYear(): number {
  const now = new Date().getFullYear();
  if (typeof window === 'undefined') return now;
  const y = Number(new URLSearchParams(window.location.search).get('butceYili'));
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now;
}

export function SalesBudgets() {
  const { api, accountId } = useSession();
  const [year, setYear] = useState(initialYear);
  const q = useQuery({
    queryKey: ['sales-budgets', accountId, year],
    queryFn: () => api.get<BudgetOverview>(`/sales-targets/budgets?year=${year}`),
    enabled: !!accountId,
  });
  const [editing, setEditing] = useState<BudgetBranch | null>(null);
  const thisYear = new Date().getFullYear();
  const years = [thisYear - 1, thisYear, thisYear + 1].includes(year) ? [thisYear - 1, thisYear, thisYear + 1] : [year, thisYear - 1, thisYear, thisYear + 1].sort();
  const d = q.data;
  const rows = d?.branches ?? [];
  const multiBusiness = new Set(rows.map((r) => r.businessId)).size > 1;
  const nameOf = (r: BudgetBranch) => (multiBusiness ? `${r.businessName} · ${r.branchName}` : r.branchName);
  const label = translate('{year} ciro bütçesi', { year });

  return (
    <Box component="section" id="ciro-butcesi" aria-label={translate('Aylık ciro bütçesi')} sx={{ mt: 3 }} data-tour="ciro-butcesi">
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Typography variant="h6">{translate('Aylık ciro bütçesi')}</Typography>
          <TextField select size="small" label={translate('Yıl')} value={year} onChange={(e) => setYear(Number(e.target.value))} sx={{ minWidth: 100 }}>
            {years.map((y) => (
              <MenuItem key={y} value={y}>
                {y}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        {d && <BudgetTransfer year={year} canManage={d.canManage} />}
      </Stack>
      {q.isPending && <Loading label={translate('Ciro bütçesi yükleniyor')} />}
      <ErrorAlert error={q.error} />
      {d && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 1.5 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Yıl bütçesi')} value={d.total.budget ? fmtMoney(d.total.budget) : '–'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Gerçekleşen')} value={fmtMoney(d.total.actual)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('İlerleme')} value={pctText(d.total.progressPct)} note={translate('Gerçekleşen / yıl bütçesi')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Geride kalan şube')} value={String(d.total.behind)} trend={d.total.behind ? 'bad' : 'neutral'} note={translate('Bu ay beklenenin eşiği altında')} />
            </Grid>
          </Grid>
          {d.total.budget === 0 && (
            <Alert severity="info" sx={{ mb: 1.5 }}>
              {translate('{year} için bütçe girilmemiş.', { year })}{' '}{d.canManage ? translate('Şubenin satırındaki "Bütçe gir" ile ya da Excel dosyasıyla girebilirsiniz; geçen yılın satışından büyüme oranıyla önerilebilir.') : translate('Bütçeyi satış yöneticisi girer.')}
            </Alert>
          )}
          <ResponsiveTable
            label={label}
            rows={rows}
            rowKey={(r) => r.branchId}
            empty={translate('Görebildiğiniz şube yok.')}
            card={(r) => ({
              title: nameOf(r),
              badge: <Chip size="small" variant="outlined" label={pctText(r.year.progressPct)} />,
              fields: [
                { label: translate('Yıl bütçesi'), value: r.year.budget ? fmtMoney(r.year.budget) : '–' },
                { label: translate('Gerçekleşen'), value: fmtMoney(r.year.actual) },
                { label: translate('Geçen yıla göre'), value: pctText(r.year.changeVsLastYear) },
                ...r.months
                  .filter((m) => m.budget !== null)
                  .map((m) => ({ label: translate(MONTHS[m.month - 1]), value: `${fmtMoney(m.actual)} / ${fmtMoney(m.budget!)} · ${pctText(m.progressPct)} · ${translate(STATUS[m.status].label)}` })),
              ],
              actions: r.canManage ? (
                <Button size="small" onClick={() => setEditing(r)}>
                  {r.year.budget ? translate('Düzenle') : translate('Bütçe gir')}
                </Button>
              ) : undefined,
            })}
          >
            <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label={label}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Şube')}</TableCell>
                    {SHORT.map((m, i) => (
                      <TableCell key={m} align="right">
                        {shortMonth(i)}
                      </TableCell>
                    ))}
                    <TableCell align="right">{translate('Yıl')}</TableCell>
                    <TableCell align="right" />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.branchId}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{nameOf(r)}</TableCell>
                      {r.months.map((m) => (
                        <TableCell key={m.month} align="right">
                          <MonthCell m={m} />
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="body2">{fmtMoney(r.year.actual)}</Typography>
                        <Typography variant="caption" color="text.secondary" component="div">
                          {r.year.budget ? `${pctText(r.year.progressPct)} / ${fmtMoney(r.year.budget)}` : translate('Bütçe yok')}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">
                        {r.canManage && (
                          <Button size="small" onClick={() => setEditing(r)}>
                            {r.year.budget ? translate('Düzenle') : translate('Bütçe gir')}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {rows.length > 1 && (
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600 }}>{translate('Toplam')}</TableCell>
                      {d.totals.map((t) => (
                        <TableCell key={t.month} align="right" sx={{ fontWeight: 600 }}>
                          {t.budget ? pctText(t.progressPct) : '–'}
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={{ fontWeight: 600 }}>
                        {pctText(d.total.progressPct)}
                      </TableCell>
                      <TableCell />
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
        </>
      )}
      {editing && <BudgetDialog row={editing} year={year} onClose={() => setEditing(null)} />}
    </Box>
  );
}
