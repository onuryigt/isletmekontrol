/**
 * Vardiya planında 56. aşama: kural tabanlı "Plan öner", hazır vardiya
 * şeridiyle tek dokunuşla atama ve bu hafta planı olmayanlar.
 */
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import type { QuickShift } from '../../api/phase41';
import type { Shift } from '../../api/types';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { availabilityConflict } from '../../lib/availability';
import { fmtDateTime, fmtDay, shiftTimes } from '../../lib/format';
import { useQuickShifts } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';
import { shiftBlockConflict, shiftWarningConflict } from '../../lib/shiftIssues';
import { fmtHours, SUGGEST_INVALIDATE, type SuggestionDraftResult, type SuggestionItem, type SuggestionPreview, type SuggestionRun, useSuggestionRuns } from '../../lib/shiftSuggest';
import { DraftOutcome, type WriteTarget, WriteTargetChoice } from './ShiftDraftTarget';
import { t } from '../../i18n';

const SHIFT_INVALIDATE = [...SUGGEST_INVALIDATE, 'attendance-me'];

function PreviewSummary({ preview: p, fillTargets }: { preview: SuggestionPreview; fillTargets: boolean }) {
  const gaps = p.people
    .map(x => (x.targetMinutes ?? 0) - x.plannedMinutes - x.suggestedMinutes)
    .filter(minutes => minutes > 0);
  const warning = gaps.length > 0 || p.uncovered.length > 0;
  return (
    <Alert severity={warning ? 'warning' : p.items.length ? 'info' : 'success'}>
      {(!gaps.length || p.items.length > 0 || p.uncovered.length > 0) && <div>{p.summary}</div>}
      {gaps.length > 0 && (
        <Typography variant="body2">
          {t('{n} kişinin haftalık hedefi için toplam {sure} eksik.', { n: gaps.length, sure: fmtHours(gaps.reduce((a, b) => a + b, 0)) })}{' '}
          {!fillTargets ? t('Hedefleri doldurma seçeneği kapalı.') : p.counts.quickShifts === 0 ? t('Önce hazır vardiya ekleyin.') : null}
        </Typography>
      )}
    </Alert>
  );
}

function canUndo(r: SuggestionRun, weekStart: string) {
  return r.weekStart === weekStart && r.status === 'APPLIED' && r.shiftCount > 0 && r.canUndo;
}

/** Öneri penceresi: önizleme, seçim, uygulama ve bu haftanın önceki uygulamaları (geri alma). */
export function SuggestPlanDialog({ open, onClose, branchId, weekStart, onApplied }: { open: boolean; onClose(): void; branchId: string; weekStart: string; onApplied(text: string): void }) {
  const [fillTargets, setFillTargets] = useState(true);
  const [notify, setNotify] = useState(false);
  // Varsayılan: taslağa yaz. Yayın, "Tümünü onayla" ile yöneticinin elinde kalır.
  const [target, setTarget] = useState<WriteTarget>('draft');
  const [drafted, setDrafted] = useState<SuggestionDraftResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const preview = useAccountMutation((api, body: object) => api.post<SuggestionPreview>('/shift-suggestions/preview', body), []);
  const apply = useAccountMutation(
    (api, body: object) =>
      api.post<{ id: string | null; created: number; minutes: number; notified: number | boolean; warningCount: number } & Partial<SuggestionDraftResult>>('/shift-suggestions/apply', body),
    SHIFT_INVALIDATE,
  );
  const undo = useAccountMutation((api, id: string) => api.post<{ removed: number; kept: number }>(`/shift-suggestions/${id}/undo`), SHIFT_INVALIDATE);
  const runs = useSuggestionRuns(branchId, weekStart, open);
  const reopen = useAccountMutation((api, id: string) => api.post<SuggestionDraftResult>(`/shift-suggestions/${id}/reopen`), SHIFT_INVALIDATE);
  const [undoing, setUndoing] = useState<SuggestionRun | null>(null);
  const undoingDraft = undoing?.target === 'draft';
  const checking = useRef<symbol | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [changed, setChanged] = useState(false);

  const run = (fill = fillTargets) =>
    preview.mutate({ branchId, weekStart, fillTargets: fill }, { onSuccess: (r) => setPicked(new Set(r.items.map((i) => i.key))) });

  useEffect(() => {
    setUndoing(null);
    setVerifying(false);
    setChanged(false);
    if (open) {
      apply.reset();
      setDrafted(null);
      run();
    }
    return () => { checking.current = null; };
    // Pencere her açıldığında yeni önizleme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, branchId, weekStart]);

  const p = preview.data?.weekStart === weekStart && preview.data.branchId === branchId ? preview.data : undefined;
  const byDay = useMemo(() => {
    const m = new Map<string, SuggestionItem[]>();
    for (const i of p?.items ?? []) m.set(i.day, [...(m.get(i.day) ?? []), i]);
    return [...m.entries()];
  }, [p]);
  const chosen = (p?.items ?? []).filter((i) => picked.has(i.key));
  const chosenMinutes = chosen.reduce((s, i) => s + i.minutes, 0);
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPicked(next);
  };
  const toDraft = target === 'draft';
  const doApply = () =>
    apply.mutate(
      {
        branchId,
        weekStart,
        ...(toDraft ? { target: 'draft' } : { notify }),
        items: chosen.map((i) => ({ membershipId: i.membershipId, startsAt: i.startsAt, endsAt: i.endsAt, stationId: i.stationId, label: i.label })),
      },
      {
        onSuccess: (r) => {
          if (r.target === 'draft') {
            const d = r as SuggestionDraftResult;
            setDrafted(d);
            onApplied(d.skippedCount ? t('{created} önerilen vardiya taslağa yazıldı ({saat}), {atlanan} satır atlandı. Kimseye bildirim gitmedi; taslakları onaylayınca yayınlanır.', { created: d.created, saat: fmtHours(d.minutes), atlanan: d.skippedCount }) : t('{created} önerilen vardiya taslağa yazıldı ({saat}). Kimseye bildirim gitmedi; taslakları onaylayınca yayınlanır.', { created: d.created, saat: fmtHours(d.minutes) }));
            return;
          }
          onApplied(
            (r.notified ? t('{created} önerilen vardiya eklendi ({saat}), {kisi} kişiye bildirim gitti', { created: r.created, saat: fmtHours(r.minutes), kisi: String(r.notified) }) : t('{created} önerilen vardiya eklendi ({saat})', { created: r.created, saat: fmtHours(r.minutes) })) + (r.warningCount ? t('. {n} planlama uyarısı var, plandaki uyarılara bakın', { n: r.warningCount }) : '') + '.',
          );
          onClose();
        },
        onError: () => run(),
      },
    );

  return (
    <Dialog open={open} onClose={apply.isPending || undo.isPending || reopen.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('Plan öner')}</DialogTitle>
      <DialogContent>
        {drafted ? (
          <Stack spacing={2}>
            <DraftOutcome created={drafted.created} skipped={drafted.skipped} skippedCount={drafted.skippedCount} warnings={drafted.warningCount} />
            <Typography variant="body2" color="text.secondary">
              {t('Taslaklar plandaki hücrelerde kesik çizgiyle görünür. Gözden geçirip "Tümünü onayla" ile yayınlayabilir, gerekirse "Önerilere dön" ile bu öneriyi geri alabilirsiniz.')}
            </Typography>
          </Stack>
        ) : (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t('Öneri; kadro kurallarındaki eksikleri, kişilerin müsaitliğini, iznini, haftalık hedef ve sınırlarını, dinlenme ve üst üste gün kurallarını, istasyonlarını ve hazır vardiyaları hesaba katar. Hiçbir şey siz onaylamadan eklenmez.')}
          </Typography>
          <FormControlLabel
            control={
              <Switch
                checked={fillTargets}
                onChange={(e) => {
                  setFillTargets(e.target.checked);
                  run(e.target.checked);
                }}
              />
            }
            label={t('Haftalık hedefi dolmayanlara da vardiya öner')}
          />
          <ErrorAlert error={preview.error ?? apply.error ?? runs.error} />
          {(changed || (apply.error instanceof ApiError && apply.error.code === 'SUGGESTION_CONFLICT')) && (
            <Alert severity="info">{t('Plan siz bakarken değişti; öneri yenilendi.')}</Alert>
          )}
          {preview.isPending || !p ? (
            <Loading rows={3} />
          ) : (
            <>
              <PreviewSummary preview={p} fillTargets={fillTargets} />
              {byDay.length > 0 && (
                <TableContainer>
                  <Table size="small" aria-label={t('Önerilen vardiyalar')}>
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox">
                          <Checkbox
                            checked={picked.size === p.items.length}
                            indeterminate={picked.size > 0 && picked.size < p.items.length}
                            onChange={(e) => setPicked(e.target.checked ? new Set(p.items.map((i) => i.key)) : new Set())}
                            slotProps={{ input: { 'aria-label': t('Hepsini seç') } }}
                          />
                        </TableCell>
                        <TableCell>{t('Gün')}</TableCell>
                        <TableCell>{t('Kişi')}</TableCell>
                        <TableCell>{t('Saat')}</TableCell>
                        <TableCell>{t('İstasyon')}</TableCell>
                        <TableCell>{t('Neden')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {byDay.flatMap(([day, items]) =>
                        items.map((i) => (
                          <TableRow key={i.key} hover>
                            <TableCell padding="checkbox">
                              <Checkbox checked={picked.has(i.key)} onChange={() => toggle(i.key)} slotProps={{ input: { 'aria-label': `${i.personName} ${fmtDay(day)} ${i.start}-${i.end}` } }} />
                            </TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(day)}</TableCell>
                            <TableCell>{i.personName}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              {i.start}–{i.end}
                              {i.label ? (
                                <Typography component="span" variant="caption" color="text.secondary">
                                  {' '}
                                  · {i.label.replace('(kadro kuralı)', t('(kadro kuralı)'))}
                                </Typography>
                              ) : null}
                            </TableCell>
                            <TableCell>{i.stationName ?? '-'}</TableCell>
                            <TableCell>
                              <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                                <Chip size="small" label={i.kind === 'STAFFING' ? t('Kadro açığı') : t('Haftalık hedef')} />
                                {i.reasons.map((r) => (
                                  <Typography key={r} variant="caption" color="text.secondary" component="span">
                                    {r}
                                  </Typography>
                                ))}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        )),
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              {p.uncovered.length > 0 && (
                <Alert severity="warning">
                  <Typography variant="body2" fontWeight={600}>
                    {t('Kapanmayan açıklar')}
                  </Typography>
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    {p.uncovered.map((g) => (
                      <li key={`${g.ruleId}-${g.day}-${g.start}`}>
                        <Typography variant="body2">
                          {fmtDay(g.day)} {g.start}–{g.end}: {t('{planli}/{gereken} kişi.', { planli: g.planned, gereken: g.required })} {g.message}
                        </Typography>
                      </li>
                    ))}
                  </Box>
                </Alert>
              )}
              {p.people.some((x) => x.suggestedMinutes > 0 || x.targetMinutes !== null) && (
                <TableContainer>
                  <Table size="small" aria-label={t('Kişilere göre öneri')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('Kişi')}</TableCell>
                        <TableCell align="right">{t('Planlı')}</TableCell>
                        <TableCell align="right">{t('Önerilen')}</TableCell>
                        <TableCell align="right">{t('Hedef')}</TableCell>
                        <TableCell align="right">{t('Sınır')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {p.people.map((x) => (
                        <TableRow key={x.membershipId}>
                          <TableCell>{x.personName}</TableCell>
                          <TableCell align="right">{fmtHours(x.plannedMinutes)}</TableCell>
                          <TableCell align="right">{x.suggestedMinutes ? fmtHours(x.suggestedMinutes) : '-'}</TableCell>
                          <TableCell align="right">{x.targetMinutes === null ? t('Hedef yok') : fmtHours(x.targetMinutes)}</TableCell>
                          <TableCell align="right">{fmtHours(x.limitMinutes)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </>
          )}

          {(runs.data?.length ?? 0) > 0 && (
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {t('Bu haftanın önerileri')}
              </Typography>
              <ErrorAlert error={undo.error ?? reopen.error} />
              <Stack spacing={0.75}>
                {runs.data!.map((r) => (
                  <Stack key={r.id} direction="row" alignItems="center" spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, px: 1.5, py: 0.75 }}>
                    <Typography variant="body2" sx={{ flex: 1 }}>
                      {fmtDateTime(r.createdAt)} · {r.createdByName ?? t('Bilinmeyen kişi')} · {r.target === 'draft' ? t('{n} taslak', { n: r.shiftCount }) : t('{n} vardiya', { n: r.shiftCount })}, {fmtHours(r.minutes)}
                      {r.status === 'UNDONE'
                        ? (!r.kept ? t(' · geri alındı ({removed} silindi)', { removed: r.removed }) : r.target === 'draft' ? t(' · geri alındı ({removed} silindi, {kalan} onaylandığı ya da değiştirildiği için kaldı)', { removed: r.removed, kalan: r.kept }) : t(' · geri alındı ({removed} silindi, {kalan} değiştirildiği için kaldı)', { removed: r.removed, kalan: r.kept }))
                        : ''}
                    </Typography>
                    {r.canReopen && (
                      <Button size="small" disabled={reopen.isPending} onClick={() => reopen.mutate(r.id, { onSuccess: (d) => setDrafted(d) })} aria-label={t('{zaman} önerisini yeniden taslağa aç', { zaman: fmtDateTime(r.createdAt) })}>
                        {t('Yeniden aç|öneri')}
                      </Button>
                    )}
                    {!runs.isError && canUndo(r, weekStart) && (
                      <Button size="small" onClick={() => { undo.reset(); setChanged(false); setUndoing(r); }}>
                        {t('Geri al')}
                      </Button>
                    )}
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
          <WriteTargetChoice value={target} onChange={setTarget} />
        </Stack>
        )}
      </DialogContent>
      {drafted ? (
        <DialogActions sx={{ px: 3 }}>
          <Button onClick={() => setDrafted(null)}>{t('Önerilere dön')}</Button>
          <Button variant="contained" onClick={onClose} disabled={apply.isPending || undo.isPending || reopen.isPending}>
            {t('Taslakları göster')}
          </Button>
        </DialogActions>
      ) : (
      <DialogActions sx={{ justifyContent: 'space-between', px: 3, flexWrap: 'wrap', gap: 1 }}>
        {toDraft ? <span /> : <FormControlLabel control={<Switch checked={notify} onChange={(e) => setNotify(e.target.checked)} />} label={t('Kişilere bildir')} />}
        <Stack direction="row" spacing={1}>
          <Button onClick={onClose} disabled={apply.isPending || undo.isPending || reopen.isPending}>{t('Kapat')}</Button>
          <Button variant="contained" disabled={!chosen.length || apply.isPending || preview.isPending} onClick={doApply}>
            {chosen.length ? (toDraft ? t('{n} vardiyayı taslağa yaz ({saat})', { n: chosen.length, saat: fmtHours(chosenMinutes) }) : t('{n} vardiyayı ekle ({saat})', { n: chosen.length, saat: fmtHours(chosenMinutes) })) : t('Vardiya seçin')}
          </Button>
        </Stack>
      </DialogActions>
      )}
      <ConfirmDialog
        open={!!undoing}
        title={t('Öneri geri alınsın mı?')}
        text={
          undoingDraft
            ? t('Bu öneriyle yazılan taslaklar silinir. Onaylanıp yayınlanmış ya da sonradan değiştirilmiş taslaklar yerinde kalır. Kimseye bildirim gitmez.')
            : t('Bu öneriyle eklenen vardiyalar silinir. Sonradan değiştirilen ya da mesaisi başlamış vardiyalar yerinde kalır.')
        }
        confirmLabel={t('Geri al')}
        danger
        busy={undo.isPending}
        blocked={verifying}
        error={undo.error}
        onConfirm={async () => {
          if (!undoing || checking.current || undo.isPending) return;
          const token = Symbol();
          checking.current = token;
          setVerifying(true);
          const fresh = await runs.refetch();
          if (checking.current !== token) return;
          checking.current = null;
          setVerifying(false);
          if (fresh.isError || !fresh.data?.some(r => r.id === undoing.id && r.target === undoing.target && canUndo(r, weekStart))) {
            setUndoing(null);
            setChanged(!fresh.isError);
            run();
            return;
          }
          undo.mutate(undoing.id, {
            onSuccess: (r) => {
              setUndoing(null);
              onApplied(
                !r.kept
                  ? undoingDraft ? t('Öneri geri alındı: {removed} taslak silindi.', { removed: r.removed }) : t('Öneri geri alındı: {removed} vardiya silindi.', { removed: r.removed })
                  : undoingDraft
                    ? t('Öneri geri alındı: {removed} taslak silindi, {kalan} taslak onaylandığı ya da değiştirildiği için yerinde kaldı.', { removed: r.removed, kalan: r.kept })
                    : t('Öneri geri alındı: {removed} vardiya silindi, {kalan} vardiya değiştirildiği için yerinde kaldı.', { removed: r.removed, kalan: r.kept }),
              );
              setDrafted(null);
              run();
            },
          });
        }}
        onClose={() => { checking.current = null; setVerifying(false); setUndoing(null); }}
      />
    </Dialog>
  );
}

/** "Plan öner" düğmesi ve penceresi. */
export function SuggestPlanButton(props: { branchId: string; weekStart: string; onApplied(text: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outlined" startIcon={<AutoFixHighIcon />} onClick={() => setOpen(true)}>
        {t('Plan öner')}
      </Button>
      <SuggestPlanDialog open={open} onClose={() => setOpen(false)} {...props} />
    </>
  );
}

/**
 * Hazır vardiya şeridi: bir hazır vardiya seçiliyken hücredeki "+" doğrudan
 * o saatlerle vardiya ekler. Tanım yoksa hiçbir şey göstermez.
 */
export function QuickShiftStrip({ businessId, armed, onArm }: { businessId?: string; armed: QuickShift | null; onArm(q: QuickShift | null): void }) {
  const quick = useQuickShifts(businessId);
  if (!quick.data?.length) return null;
  return (
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 2, '@media print': { display: 'none' } }} role="group" aria-label={t('Hazır vardiya şeridi')}>
      <Typography variant="body2" color="text.secondary">
        {t('Hızlı vardiya:')}
      </Typography>
      {quick.data.map((q) => {
        const on = armed?.id === q.id;
        return (
          <Chip
            key={q.id}
            size="small"
            variant={on ? 'filled' : 'outlined'}
            color={on ? 'primary' : 'default'}
            aria-pressed={on}
            label={`${q.name} ${q.start}–${q.end}${q.stationName ? ` · ${q.stationName}` : ''}`}
            onClick={() => onArm(on ? null : q)}
          />
        );
      })}
      {armed && (
        <Typography variant="caption" color="text.secondary">
          {t('Hücredeki + ile "{kisi}" doğrudan eklenir. Bırakmak için yeniden dokunun.', { kisi: armed.name })}
        </Typography>
      )}
    </Stack>
  );
}

/** Seçili hazır vardiyayı tek dokunuşla ekler; uyarı ya da engel olursa ayrıntılı pencereye düşer. */
export function useQuickAssign(branchId: string, onNeedsDialog: (day: string, membershipId: string, start: string, end: string) => void) {
  const save = useAccountMutation((api, body: object) => api.post<Shift>('/shifts', body), SHIFT_INVALIDATE);
  const [problem, setProblem] = useState<string | null>(null);
  const assign = (q: QuickShift, day: string, membershipId: string) => {
    const { startsAt, endsAt } = shiftTimes(day, q.start, q.end);
    setProblem(null);
    save.mutate(
      { branchId, membershipId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), ...(q.stationId ? { stationId: q.stationId } : {}) },
      {
        onError: (err) => {
          if (availabilityConflict(err) || shiftWarningConflict(err) || shiftBlockConflict(err)) onNeedsDialog(day, membershipId, q.start, q.end);
          else setProblem(err instanceof ApiError ? err.message : 'Vardiya kaydedilemedi.');
        },
      },
    );
  };
  return { assign, busy: save.isPending, problem, clear: () => setProblem(null) };
}

/** Bu hafta hiç vardiyası olmayan kişiler. */
export function NoPlanNotice({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <Tooltip title={names.join(', ')}>
      <Alert severity="info" sx={{ mb: 2 }}>
        {t('Bu hafta planı olmayan {n} kişi: {adlar}', { n: names.length, adlar: names.slice(0, 5).join(', ') })}
        {names.length > 5 ? t(' ve {kalan} kişi daha', { kalan: names.length - 5 }) : ''}.
      </Alert>
    </Tooltip>
  );
}
