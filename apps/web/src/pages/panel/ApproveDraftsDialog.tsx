/**
 * Taslak haftayı yayınlamadan önce ne olacağını gösterir: yayınlanan ve
 * taslakta kalan vardiyalar, uyarılar ve onaydan sonraki hafta
 * (docs/sozlesme/vardiya-onay-onizleme.md). Rakamlar sunucunun gerçek onayından
 * gelir; onay yalnız burada görülen taslakları yayınlar.
 */
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';

import type { Shift, ShiftWeekSummary } from '../../api/types';
import { useSession } from '../../lib/session';
import { errorText } from '../../components/common';
import { fmtDay, fmtMoney, fmtPct, dayKey, timeOf } from '../../lib/format';
import { weekBalance } from '../../lib/shiftBalance';
import { t } from '../../i18n';
import { type DraftIssue, draftIssueLabel, type SkippedDraft, skippedLine } from './ShiftDrafts';
import { shiftSourceLabel } from './ShiftOrigin';
import { minutesText } from './ShiftWeekInsights';

export interface ApprovePreview {
  weekStart: string;
  /** Önizlemeye giren taslaklar; onay bunlarla gönderilir. */
  draftIds: string[];
  shifts: number;
  openShifts: number;
  people: { membershipId: string; personName: string; shifts: number; minutes: number }[];
  sources: Partial<Record<NonNullable<Shift['source']>, number>>;
  skipped: SkippedDraft[];
  warned: { id: string; membershipId: string | null; personName: string; startsAt: string; endsAt: string; issues: DraftIssue[] }[];
  before: ShiftWeekSummary['totals'];
  after: ShiftWeekSummary;
  gaps: { day: string; start: string; end: string; required: number; before: number; planned: number }[];
}

/** Bir listede ilk bakışta gösterilen satır. */
const FIRST = 4;

export type ApproveRange = { branchId: string; from: string; to: string };

function usePreview(range: ApproveRange, draftIds: string[] | undefined, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['shift-approve-preview', accountId, range.branchId, range.from, draftIds ?? null],
    queryFn: () => api.post<ApprovePreview>('/shift-drafts/approve-preview', { ...range, ...(draftIds ? { draftIds } : {}) }),
    enabled: !!accountId && enabled,
    placeholderData: keepPreviousData,
    // Pencere her açılışta bugünkü planı okur.
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

function Part({ title, items, children }: { title: string; items: string[]; children?: ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h3" variant="subtitle2">
        {title}
      </Typography>
      <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5 }}>
        {(all ? items : items.slice(0, FIRST)).map((x, i) => (
          <Typography component="li" variant="body2" key={i} sx={{ overflowWrap: 'anywhere' }}>
            {x}
          </Typography>
        ))}
      </Box>
      {items.length > FIRST && (
        <Button onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>
          {all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}
        </Button>
      )}
      {children}
    </Box>
  );
}

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Onaydan sonra kişi eksiği kalan saatler: kadro kuralı, sonra satış beklenen ama yetişilemeyen saatler. */
function gapLines(p: ApprovePreview): string[] {
  const rule = p.gaps.map((g) => t('{gun} {saat}: en az {gerekli} kişi gerekli, planda {var} kişi var.', { gun: fmtDay(`${g.day}T12:00:00`), saat: `${g.start}–${g.end}`, gerekli: g.required, var: g.planned }));
  const sales = (weekBalance(p.after, dayKey(new Date()))?.blocks ?? [])
    .filter((b) => b.kind !== 'OVER')
    .map((b) => {
      const v = { gun: fmtDay(`${b.date}T12:00:00`), saat: `${hour(b.from)}–${hour(b.to)}`, tutar: fmtMoney(b.expected, p.after.currency), n: b.people };
      return b.kind === 'EMPTY' ? t('{gun} {saat}: {tutar} satış bekleniyor, planda kimse yok.', v) : t('{gun} {saat}: beklenen {tutar} satış için {n} kişi az görünüyor.', v);
    });
  return [...rule, ...sales];
}

function moneyLine(p: ApprovePreview): string | null {
  const { before, after } = { before: p.before, after: p.after.totals };
  if (after.plannedCost === null) return null;
  const v = { once: fmtMoney(before.plannedCost ?? 0, p.after.currency), sonra: fmtMoney(after.plannedCost, p.after.currency), oran: fmtPct(after.ratio ?? 0) };
  return after.ratio === null ? t('Personel maliyeti {once} yerine {sonra} olur.', v) : t('Personel maliyeti {once} yerine {sonra} olur; beklenen cironun {oran} kadarı.', v);
}

function Body({ p, warned, hold, onHold, busy }: { p: ApprovePreview; warned: ApprovePreview['warned']; hold: boolean; onHold(on: boolean): void; busy: boolean }) {
  const over = p.after.people.filter((x) => x.overLimit);
  // Uyarıda haftalık süresi yazan kişi ikinci kez sayılmaz.
  const told = new Set(p.warned.filter((w) => w.issues.some((i) => i.kind === 'WEEKLY_HOURS')).map((w) => w.membershipId));
  const gaps = gapLines(p);
  const money = moneyLine(p);
  const sources = Object.entries(p.sources).map(([k, n]) => `${shiftSourceLabel(k as Shift['source']) ?? k} ${n}`);
  const clean = !p.skipped.length && !warned.length && !over.length && !gaps.length;
  return (
    <Stack spacing={2} sx={{ opacity: busy ? 0.6 : 1 }} aria-busy={busy}>
      <Box role="status">
        <Typography sx={{ fontWeight: 600 }}>
          {p.shifts ? t('{n} vardiya yayınlanır, {kisi} kişiye bildirim gider.', { n: p.shifts, kisi: p.people.length }) : p.openShifts ? '' : t('Yayınlanacak vardiya yok.')}{' '}
          {p.openShifts > 0 && t('{n} açık vardiya yayınlanır; personel başvurur.', { n: p.openShifts })}
        </Typography>
        {sources.length > 0 && (
          <Typography variant="body2" color="text.secondary">
            {t('Kaynağı: {liste}', { liste: sources.join(', ') })}
          </Typography>
        )}
      </Box>
      <Part title={t('Yayınlanmaz, taslakta kalır')} items={p.skipped.map(skippedLine)} />
      <Part
        title={t('Uyarısı olanlar')}
        items={warned.map((w) => `${w.personName}, ${fmtDay(w.startsAt)} ${timeOf(w.startsAt)}–${timeOf(w.endsAt)}: ${w.issues.map((i) => (draftIssueLabel(i) ? `${draftIssueLabel(i)}: ${i.message}` : i.message)).join(' · ')}`)}
      >
        <FormControlLabel sx={{ minHeight: 44 }} control={<Switch checked={hold} onChange={(e) => onHold(e.target.checked)} />} label={t('Bunları taslakta bırak')} />
      </Part>
      <Box component="section" aria-label={t('Onaydan sonra bu hafta')}>
        <Typography component="h3" variant="subtitle2">
          {t('Onaydan sonra bu hafta')}
        </Typography>
        <Typography variant="body2">{t('Planlanan süre {once} yerine {sonra} olur.', { once: minutesText(p.before.plannedMinutes), sonra: minutesText(p.after.totals.plannedMinutes) })}</Typography>
        {money && <Typography variant="body2">{money}</Typography>}
        {p.after.costVisible && p.after.missingRates.length > 0 && (
          <Typography variant="body2" color="text.secondary">
            {t('Ücreti girilmediği için maliyete katılmayanlar: {kisiler}.', { kisiler: p.after.missingRates.map((x) => x.personName).join(', ') })}
          </Typography>
        )}
        {clean && <Typography variant="body2">{t('Sınırı aşan kişi ya da kişi eksiği görünmüyor.')}</Typography>}
      </Box>
      <Part
        title={t('Haftalık sınırı aşanlar')}
        items={over.filter((x) => !told.has(x.membershipId)).map((x) => (x.limitMinutes ? t('{ad}: {plan}, sınırı {sinir}.', { ad: x.personName, plan: minutesText(x.weekMinutes), sinir: minutesText(x.limitMinutes) }) : `${x.personName}: ${minutesText(x.weekMinutes)}`))}
      />
      <Part title={t('Kişi eksiği kalan saatler')} items={gaps} />
    </Stack>
  );
}

export function ApproveDraftsDialog({ range, count, busy, error, onApprove, onClose }: { range: ApproveRange; count: number; busy: boolean; error: unknown; onApprove(draftIds: string[] | undefined): void; onClose(): void }) {
  const first = usePreview(range, undefined, true);
  const [hold, setHold] = useState(false);
  const warned = first.data?.warned ?? [];
  const kept = first.data?.draftIds.filter((id) => !warned.some((w) => w.id === id));
  const second = usePreview(range, kept, hold && !!kept);
  const q = hold ? second : first;
  const p = q.data ?? first.data;
  const total = p ? p.shifts + p.openShifts : count;
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="draft-approve-title">
      <DialogTitle id="draft-approve-title">{t('Haftayı onaylarsanız')}</DialogTitle>
      <DialogContent>
        {!p && !first.error && (
          <Stack direction="row" spacing={1} alignItems="center" role="status">
            <CircularProgress size={18} aria-hidden />
            <Typography variant="body2" color="text.secondary">
              {t('Taslaklar denetleniyor…')}
            </Typography>
          </Stack>
        )}
        {p && <Body p={p} warned={warned} hold={hold} onHold={setHold} busy={q.isFetching} />}
        {q.error && (
          <Alert severity="warning" sx={{ mt: p ? 2 : 0 }} action={<Button color="inherit" onClick={() => void q.refetch()}>{t('Yeniden dene')}</Button>}>
            {t('Özet hazırlanamadı: {neden} Yine de onaylayabilirsiniz; engeli olan taslaklar yayınlanmaz.', { neden: errorText(q.error) })}
          </Alert>
        )}
        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {errorText(error)}
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" disabled={busy || (q.isFetching && !q.error) || !total} onClick={() => onApprove(hold ? kept : p?.draftIds)}>
          {t('Onayla ve yayınla ({n})', { n: total })}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
