import { Alert, Box, Button, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router-dom';

import type { NotificationPreferences } from '../../api/types';
import { numberFormat, t } from '../../i18n';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { cellText, datePresets, reportPeriodLimits, reportQs, REPORTS_PATH, type SalesReport } from '../../lib/salesReports';
import { useSession } from '../../lib/session';
import { ErrorAlert, Loading } from '../common';

type Question = {
  title: string;
  slug: string;
  params: Record<string, string>;
  cards: string[];
  columns: string[];
  period?: string;
};

/** Her soru mevcut raporun açık bir görünümüdür. Hesaplama ve sıralama sunucuda kalır. */
export function reportQuestions(): Question[] {
  return [
    { title: t('En çok ciro hangi kategoride?'), slug: 'sell-counts', params: { groupBy: 'category' }, cards: ['top', 'revenue'], columns: ['label', 'revenue', 'share'] },
    { title: t('En yoğun saat hangisi?'), slug: 'matrix', params: { bucket: 'hour', dim: 'total', measure: 'receipts' }, cards: ['best', 'total'], columns: [] },
    { title: t('Nakit ve kartla ne kadar tahsil edildi?'), slug: 'register', params: { groupBy: 'payment' }, cards: ['cash', 'card', 'other'], columns: [] },
    { title: t('En çok hangi ürün satıldı?'), slug: 'sell-counts', params: { groupBy: 'product' }, cards: ['most', 'quantity'], columns: [] },
    { title: t('Garsonların satış tutarları ne kadar?'), slug: 'staff-matrix', params: { groupBy: 'product', measure: 'revenue' }, cards: ['top', 'total'], columns: ['staff', 'total'] },
    { title: t('Hangi ürünler adisyondan silindi?'), slug: 'removed', params: { groupBy: 'product' }, cards: ['lines', 'total'], columns: ['label', 'quantity', 'total'], period: '7' },
    { title: t('Adisyondan hangi ürünler zayi olarak silindi?'), slug: 'removed', params: { groupBy: 'product', line: 'waste' }, cards: ['lines', 'total'], columns: ['label', 'quantity', 'total'], period: 'm2' },
    { title: t('Şube cirosu önceki döneme göre nasıl değişti?'), slug: 'branches', params: {}, cards: [], columns: ['branch', 'net', 'prevNet', 'change'] },
  ];
}

// Sunucudaki karşılaştırma, seçimin hemen öncesindeki aynı sayıda iş gününü kapsar.
function priorRange(from: string, to: string) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  const day = 86400000;
  const label = (date: number) => fmtDate(new Date(date).toISOString().slice(0, 10));
  return start === end ? label(start - day) : label(start - (end - start) - day) + ' – ' + label(start - day);
}

function Facts({ question, qs, from, to, branch }: { question: Question; qs: string; from: string; to: string; branch: Branch }) {
  const { api, accountId } = useSession();
  // Önceki tarih aralığının verisini yeni soru veya tarihin altında asla göstermeyin.
  const result = useQuery({
    queryKey: ['assistant-report', accountId, question.slug, qs], enabled: !!accountId, gcTime: 0,
    queryFn: () => api.get<SalesReport & { currency?: string | null }>('/sales-reports/' + question.slug + '?' + qs),
  });
  if (result.error) return <ErrorAlert error={result.error} onRetry={() => void result.refetch()} />;
  if (result.isFetching || result.isPending) return <Loading rows={3} />;
  const r = result.data;
  if (!r || r.branchCount !== 1 || r.slug !== question.slug || r.range?.fromDay !== from || r.range.toDay !== to ||
      !Number.isFinite(Date.parse(r.generatedAt)) || !Array.isArray(r.rows) || !Array.isArray(r.columns)) {
    return <Alert severity="warning">{t('Rapor ve tarih aralığı doğrulanamadı.')}</Alert>;
  }
  const cards = question.cards.flatMap(key => (r.cards ?? []).filter(c => c.key === key));
  const cols = question.columns.flatMap(key => r.columns.filter(c => c.key === key));
  // Eski sunucu yanıtlarken şube ayarını kullan. Satışın kayıtlı birimi önceliklidir.
  const currency = (r.currency ?? branch.currency)?.toUpperCase();
  const display: typeof cellText = (kind, value, rowKind) => {
    if ((kind === 'rowkind' ? rowKind : kind) === 'money' && typeof value === 'number' && currency && /^[A-Z]{3}$/.test(currency)) {
      return numberFormat({ style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100);
    }
    return cellText(kind, value, rowKind);
  };
  const limited = r.rows.length > 5 || (r.count ?? 0) > r.rows.length || (r.paged && r.rows.length >= r.limit);
  return (
    <Stack spacing={1.25} aria-live="polite">
      <Typography variant="caption" color="text.secondary">
        {r.title} · {t('{count} şube', { count: r.branchCount })} · {fmtDateTime(r.generatedAt)}
      </Typography>
      {cards.map(c => (
        <Box key={c.key} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, overflowWrap: 'anywhere' }}>
          <Typography variant="body2" color="text.secondary">{c.label}</Typography>
          <Box sx={{ textAlign: 'end' }}>
            <Typography variant="body2" fontWeight={650}>{display(c.kind, c.value)}</Typography>
            {c.hint && <Typography variant="caption" color="text.secondary">{c.hint}</Typography>}
          </Box>
        </Box>
      ))}
      {question.slug === 'register' && <Stack spacing={0.5}>
        <Typography variant="caption" color="text.secondary">
          {t('Yalnızca satış ödemeleri gösterilir. Cari tahsilatlar ve mobil ödemeler dahil değildir.')}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('Ödeme satırı olmayan fişler ve sadakat veya personel puanıyla ödenen tutarlar bu özete dahil değildir.')}
        </Typography>
      </Stack>}
      {question.slug === 'branches' && <Stack spacing={0.5}>
        <Typography variant="body2">{t('Önceki dönem')} · {priorRange(from, to)}</Typography>
        {to === datePresets(businessDate(branch, new Date(r.generatedAt))).find(p => p.key === 'today')?.to &&
          <Typography variant="caption">{t('Bugünkü satışlar henüz tamamlanmadı. Önceki dönem tam günleri kapsar.')}</Typography>}
      </Stack>}
      {cols.length === question.columns.length && !!cols.length && !!r.rows.length && (
        <TableContainer>
          <Table size="small" aria-label={question.title} sx={{ '& th, & td': { px: 0.75, fontVariantNumeric: 'tabular-nums' } }}>
            {question.slug === 'branches' && r.rows.length === 1 ? (
              <TableBody>{cols.map(c => (
                <TableRow key={c.key}>
                  <TableCell component="th" scope="row" sx={{ color: 'text.secondary' }}>{c.label}</TableCell>
                  <TableCell sx={{ textAlign: 'end', fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {display(c.kind, r.rows[0]![c.key], r.rows[0]!._kind)}
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            ) : (
              <>
                <TableHead><TableRow>{cols.map(c => <TableCell key={c.key}>{c.label}</TableCell>)}</TableRow></TableHead>
                <TableBody>{r.rows.slice(0, 5).map((row, index) => (
                  <TableRow key={index}>{cols.map(c => <TableCell key={c.key}>{display(c.kind, row[c.key], row._kind)}</TableCell>)}</TableRow>
                ))}</TableBody>
              </>
            )}
          </Table>
        </TableContainer>
      )}
      {(!r.rows.length && !cards.length) && <Typography variant="body2">{t('Kayıt yok')}</Typography>}
      {(cols.length !== question.columns.length || cards.length !== question.cards.length || (cols.length > 0 && limited)) && (
        <Alert severity="info">{t('Bu görünüm sınırlı. Ayrıntılar için raporu açın.')}</Alert>
      )}
    </Stack>
  );
}

type Branch = NonNullable<NotificationPreferences['assistantBriefBranches']>[number];

export function businessDate(branch: Branch, at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: branch.timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
  }).formatToParts(at);
  const part = (name: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === name)?.value);
  return new Date(part('year'), part('month') - 1, part('day') - (part('hour') < branch.cutoffHour ? 1 : 0), 12);
}

type Dates = { from: string; to: string };
export type ReportSelection = { title: string; branchId: string; period: string; draft?: Dates; applied?: boolean };

function isDay(value: string) {
  const ms = Date.parse(value);
  return value >= '2000-01-01' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function checkDates({ from, to }: Dates, today: string, cap: number) {
  if (!isDay(from) || !isDay(to)) return t('Tarih seçin.');
  if (from > to) return t('Bitiş tarihi başlangıçtan önce olamaz.');
  if (to > today) return t('En geç {tarih} seçilebilir.', { tarih: fmtDate(today) });
  const days = 1 + (Date.parse(to) - Date.parse(from)) / 86400000;
  return days > cap ? t('{n} gün seçili · En fazla {sinir} gün', { n: days, sinir: cap }) : '';
}

export function ReportAnswer({ question, branches, selection, update, back, close }: {
  question: Question; branches: Branch[]; selection: ReportSelection;
  update(next: ReportSelection): void; back(): void; close(): void;
}) {
  const issueId = useId();
  const branch = branches.find(b => b.id === selection.branchId);
  const { cap } = reportPeriodLimits(question.slug, new URLSearchParams(question.params));
  const presets = datePresets(branch ? businessDate(branch) : undefined);
  const today = presets.find(p => p.key === 'today')!.to;
  const options = presets.filter(p => Date.parse(p.to) - Date.parse(p.from) < cap * 86400000);
  const custom = selection.period === 'custom';
  // Ay sınırında üç takvim ayı raporun izin verdiği gün sayısını aşabilir.
  const period = custom || options.some(p => p.key === selection.period) ? selection.period : (question.period ?? 'month');
  const draft = selection.draft ?? { from: today, to: today };
  const issue = custom ? checkDates(draft, today, cap) : '';
  const range = custom ? (selection.applied && !issue ? draft : undefined) : options.find(p => p.key === period);
  // Özel tarih düzenlenirken eski rakamlar ve eski rapora giden bağlantı gizlenir.
  const qs = branch && range ? reportQs({ ...question.params, branchId: branch.id, from: range.from, to: range.to }) : '';
  const setDate = (key: keyof Dates, value: string) =>
    update({ ...selection, draft: { ...draft, [key]: value }, applied: false });
  return (
    <>
      <DialogTitle>{question.title}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <TextField select size="small" label={t('Şube')} value={branch?.id ?? ''}
            disabled={!!branch && branches.length === 1} onChange={e => update({ ...selection, period, branchId: e.target.value, applied: false })}>
            {branches.map(b => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
          </TextField>
          <TextField select disabled={!branch} size="small" label={t('Tarih aralığı')} value={period}
            onChange={e => update({ ...selection, period: e.target.value, applied: false,
              draft: range ? { from: range.from, to: range.to } : draft })}
            helperText={branch && !custom && range && fmtDate(range.from) + ' – ' + fmtDate(range.to)}>
            {options.map(p => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
            <MenuItem value="custom">{t('Özel aralık')}</MenuItem>
          </TextField>
          {branch && custom && (
            <Stack spacing={1}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                {(['from', 'to'] as const).map(key => (
                  <TextField key={key} type="date" size="small" fullWidth label={key === 'from' ? t('Başlangıç') : t('Bitiş')}
                    value={draft[key]} onChange={e => setDate(key, e.target.value)}
                    error={!!issue && (!isDay(draft[key]) || (isDay(draft.from) && isDay(draft.to)))}
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: {
                      min: '2000-01-01', max: today, 'aria-describedby': issue ? issueId : undefined,
                    } }} />
                ))}
              </Stack>
              {issue ? <Typography id={issueId} variant="body2" color="error" role="alert">{issue}</Typography> :
                <Typography variant="body2" color="text.secondary" aria-live="polite">
                  {fmtDate(draft.from)} – {fmtDate(draft.to)}
                </Typography>}
              <Button variant={range ? 'outlined' : 'contained'} sx={{ minHeight: 44 }} disabled={!!issue}
                aria-disabled={!!range || !!issue}
                onClick={() => { if (!issue && !range) update({ ...selection, applied: true }); }}>
                {t('Uygula')}
              </Button>
            </Stack>
          )}
          {branch && range && <Facts key={qs} question={question} qs={qs} from={range.from} to={range.to} branch={branch} />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', '& a, & button': { minHeight: 44 } }}>
        <Button onClick={back}>{t('Geri')}</Button>
        <Button onClick={close}>{t('Kapat')}</Button>
        {branch && range && <Button component={Link} onClick={close} to={REPORTS_PATH + '/' + question.slug + '?' + qs} variant="contained">{t('Raporu aç')}</Button>}
      </DialogActions>
    </>
  );
}
