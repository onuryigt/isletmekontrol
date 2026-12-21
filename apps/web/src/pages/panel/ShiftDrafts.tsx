/**
 * Taslak vardiyalar: yönetici haftayı taslak olarak kurar, gözden geçirir ve
 * "Tümünü onayla" ile yayınlar. Taslak personele görünmez, bildirim gitmez.
 * Engel çıkan taslak nedeniyle birlikte taslakta kalır.
 */
import BlockIcon from '@mui/icons-material/Block';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { FormEvent, useId, useState } from 'react';

import type { ShiftIssueKind, StaffPerson } from '../../api/types';
import { ShiftIssueBox } from '../../components/ShiftIssues';
import { errorText } from '../../components/common';
import { dsOf } from '../../design/ds';
import { addDays, dayKey, fmtDay, shiftTimes, timeOf } from '../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../lib/queries';
import { issueLabel, type ShownIssue } from '../../lib/shiftIssues';
import { srOnly } from './srOnly';

export interface ShiftDraft {
  id: string;
  branchId: string;
  /** Boş: kişisi atanmamış taslak; onayda açık vardiya olarak yayınlanır. */
  membershipId: string | null;
  unassigned?: boolean;
  /** Atanmamış taslakta "Atanmamış". */
  personName: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  stationId: string | null;
  /**
   * Taslağın bugünkü duruma göre engel ve uyarıları (`withIssues=true` ile
   * listelenince). `null`: sunucu bu taslağı denetlemedi (çok taslak); yoksa eski sunucu.
   */
  issues?: DraftIssue[] | null;
}

/** Sunucunun taslak için döndürdüğü sorun; tür listesi sunucuda web'dekinden geniş olabilir. */
export interface DraftIssue {
  kind: string;
  severity: 'BLOCK' | 'WARN';
  message: string;
}

const EXTRA_ISSUE_LABEL: Record<string, string> = { DAILY_HOURS: 'Günlük süre', WORK_DAY: 'Çalışma günü' };
const draftIssueLabel = (i: DraftIssue): string | null => issueLabel({ ...i, kind: i.kind as ShiftIssueKind }) ?? EXTRA_ISSUE_LABEL[i.kind] ?? null;

/** Taslak hücresindeki rozet: en ağır sorun belirler. Sorun yoksa null. */
export function draftBadge(issues: DraftIssue[] | null | undefined): { tone: 'crit' | 'warn'; text: string; detail: string } | null {
  if (!issues?.length) return null;
  const blocks = issues.filter((i) => i.severity === 'BLOCK');
  const warns = issues.filter((i) => i.severity === 'WARN');
  const detail = [...blocks, ...warns].map((i) => (draftIssueLabel(i) ? `${draftIssueLabel(i)}: ${i.message}` : i.message)).join(' · ');
  if (blocks.length) {
    const leave = blocks.find((i) => i.kind === 'LEAVE');
    const text = leave ? 'İzinli' : blocks.some((i) => i.kind === 'OVERLAP') ? 'Çakışma' : blocks.some((i) => i.kind === 'AVAILABILITY') ? 'Müsait değil' : 'Engel';
    return { tone: 'crit', text, detail: `Onayda yayınlanmaz. ${detail}` };
  }
  const onlyAvailability = warns.every((i) => i.kind === 'AVAILABILITY');
  return { tone: 'warn', text: onlyAvailability ? 'Müsait değil' : warns.length === 1 ? '1 uyarı' : `${warns.length} uyarı`, detail };
}

export interface SkippedDraft {
  id: string | null;
  membershipId: string | null;
  personName: string;
  startsAt: string;
  endsAt: string;
  reason: string;
}

export interface ApproveResult {
  approved: number;
  skipped: SkippedDraft[];
  warnings: number;
  people: number;
  /** Atanmamış taslaklardan yayınlanan açık vardiya sayısı. */
  openShifts?: number;
}

export interface CopyResult {
  created: number;
  skipped: SkippedDraft[];
}

const INVALIDATE = ['shift-drafts', 'shifts', 'shift-week-summary'];

/** Haftanın taslakları; yalnız planlayan için. */
export function useShiftDrafts(branchId: string | undefined, week: Date, enabled: boolean) {
  const from = week.toISOString();
  const to = addDays(week, 7).toISOString();
  // Uyarılar listeyle gelir: hücredeki rozet yüklenir yüklenmez görünür.
  const q = new URLSearchParams({ branchId: branchId ?? '', from, to, withIssues: 'true' });
  return useAccountQuery<ShiftDraft[]>('shift-drafts', `/shift-drafts?${q}`, enabled && !!branchId, [branchId, from]);
}

/** Onay ve kopyalama sonucunu tek cümleyle anlatır. */
export function approveText(r: ApproveResult): string {
  if (!r.approved && !r.skipped.length) return 'Onaylanacak taslak yoktu.';
  const open = r.openShifts ?? 0;
  const parts = [`${r.approved - open} vardiya yayınlandı`];
  if (open) parts.push(`${open} açık vardiya yayınlandı`);
  if (r.people) parts.push(`${r.people} kişiye bildirim gitti`);
  if (r.skipped.length) parts.push(`${r.skipped.length} taslak engel nedeniyle bekliyor`);
  return `${parts.join(', ')}.`;
}

export function copyText(r: CopyResult): string {
  return r.skipped.length ? `${r.created} taslak eklendi, ${r.skipped.length} satır atlandı.` : `${r.created} taslak eklendi.`;
}

const skippedLine = (s: SkippedDraft) => `${s.personName}, ${fmtDay(s.startsAt)} ${timeOf(s.startsAt)}–${timeOf(s.endsAt)}: ${s.reason}`;

/**
 * Taslak çubuğu: taslak modunu açıp kapatır, haftadaki taslak sayısını
 * gösterir; geçen haftayı taslağa kopyalar, tümünü onaylar ya da siler.
 */
export function DraftBar({
  branchId,
  week,
  drafts,
  error,
  draftMode,
  onDraftMode,
}: {
  branchId: string;
  week: Date;
  drafts: ShiftDraft[];
  error: unknown;
  draftMode: boolean;
  onDraftMode(on: boolean): void;
}) {
  const range = { branchId, from: week.toISOString(), to: addDays(week, 7).toISOString() };
  const approve = useAccountMutation((api, _: void) => api.post<ApproveResult>('/shift-drafts/approve', range), INVALIDATE);
  const discard = useAccountMutation((api, _: void) => api.post<{ discarded: number }>('/shift-drafts/discard', range), INVALIDATE);
  const copy = useAccountMutation(
    (api, _: void) => api.post<CopyResult>('/shift-drafts/copy-week', { branchId, fromWeek: dayKey(addDays(week, -7)), weekStart: dayKey(week) }),
    INVALIDATE,
  );
  const [result, setResult] = useState<{ text: string; skipped: SkippedDraft[]; severity: 'success' | 'info' | 'warning' } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const busy = approve.isPending || discard.isPending || copy.isPending;
  const failure = approve.error ?? discard.error ?? copy.error ?? (draftMode ? error : null);

  const runApprove = () =>
    approve.mutate(undefined, {
      onSuccess: (r) => setResult({ text: approveText(r), skipped: r.skipped, severity: r.skipped.length ? 'warning' : 'success' }),
    });
  const runCopy = () =>
    copy.mutate(undefined, {
      onSuccess: (r) => {
        onDraftMode(true);
        setResult({ text: copyText(r), skipped: r.skipped, severity: r.skipped.length ? 'info' : 'success' });
      },
    });

  return (
    <Card
      component="section"
      aria-label="Taslak plan"
      variant="outlined"
      sx={(t) => ({ p: 1.5, mb: 2, borderStyle: draftMode || drafts.length ? 'dashed' : 'solid', bgcolor: draftMode ? dsOf(t).surface2 : undefined, '@media print': { display: 'none' } })}
    >
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} useFlexGap flexWrap="wrap">
        <FormControlLabel control={<Switch checked={draftMode} onChange={(e) => onDraftMode(e.target.checked)} />} label="Taslak olarak planla" />
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 180 }} role="status">
          {drafts.length ? `Bu hafta ${drafts.length} taslak vardiya var. Personel onaylayana kadar görmez.` : draftMode ? 'Eklediğiniz vardiyalar taslak olur; onaylayana kadar personele görünmez.' : 'Taslak yok.'}
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={runCopy} disabled={busy}>
            Geçen haftayı taslağa kopyala
          </Button>
          {drafts.length > 0 && (
            <>
              <Button size="small" color="error" onClick={() => setConfirmDiscard(true)} disabled={busy}>
                Taslakları sil
              </Button>
              <Button size="small" variant="contained" startIcon={<DoneAllIcon />} onClick={runApprove} disabled={busy}>
                Tümünü onayla ({drafts.length})
              </Button>
            </>
          )}
        </Stack>
      </Stack>
      {failure ? (
        <Alert severity="error" sx={{ mt: 1 }}>
          {errorText(failure)}
        </Alert>
      ) : null}
      {result && (
        <Alert severity={result.severity} sx={{ mt: 1 }} onClose={() => setResult(null)}>
          {result.text}
          {result.skipped.length > 0 && (
            <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }} aria-label="Atlanan satırlar">
              {result.skipped.slice(0, 8).map((s, i) => (
                <li key={s.id ?? i}>{skippedLine(s)}</li>
              ))}
              {result.skipped.length > 8 && <li>ve {result.skipped.length - 8} satır daha</li>}
            </Box>
          )}
        </Alert>
      )}
      <Dialog open={confirmDiscard} onClose={() => setConfirmDiscard(false)} aria-labelledby="draft-discard-title">
        <DialogTitle id="draft-discard-title">Taslaklar silinsin mi?</DialogTitle>
        <DialogContent>
          <Typography>Bu haftadaki {drafts.length} taslak vardiya silinir. Onaylanmış vardiyalar etkilenmez.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDiscard(false)}>Vazgeç</Button>
          <Button
            color="error"
            variant="contained"
            disabled={discard.isPending}
            onClick={() =>
              discard.mutate(undefined, {
                onSuccess: (r) => {
                  setConfirmDiscard(false);
                  setResult({ text: `${r.discarded} taslak silindi.`, skipped: [], severity: 'info' });
                },
              })
            }
          >
            Sil
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

/**
 * Plan hücresinde taslak: kesik çizgili kutu ve "Taslak" etiketi (renk tek
 * başına anlam taşımaz). Sunucu engel ya da uyarı bildirdiyse altında rozet
 * durur; ayrıntı ipucunda ve ekran okuyucu için düğmenin açıklamasında.
 */
export function DraftBlock({ draft, onClick }: { draft: ShiftDraft; onClick(): void }) {
  const label = `${timeOf(draft.startsAt)}–${timeOf(draft.endsAt)}`;
  const badge = draftBadge(draft.issues);
  const descId = useId();
  const block = (
    <ButtonBase
      onClick={onClick}
      aria-label={`${draft.personName} ${label} taslağını düzenle`}
      aria-describedby={badge ? descId : undefined}
      sx={(t) => {
        const ds = dsOf(t);
        return {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          width: '100%',
          minWidth: 96,
          px: 1,
          py: 0.5,
          borderRadius: 1.5,
          border: `1px dashed ${badge?.tone === 'crit' ? ds.crit : badge?.tone === 'warn' ? ds.warn : ds.line2}`,
          color: ds.ink,
          textAlign: 'left',
          '&.Mui-focusVisible': { outline: `2px solid ${ds.accent}`, outlineOffset: 1 },
        };
      }}
    >
      <Box component="span" sx={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {label}
      </Box>
      <Box component="span" sx={{ fontSize: 11, color: 'text.secondary' }}>
        Taslak
      </Box>
      {badge && (
        <Box
          component="span"
          data-testid="draft-badge"
          sx={(t) => {
            const ds = dsOf(t);
            return {
              mt: 0.25,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.25,
              px: 0.5,
              borderRadius: 1,
              fontSize: 10.5,
              fontWeight: 700,
              color: badge.tone === 'crit' ? ds.crit : ds.ink,
              bgcolor: badge.tone === 'crit' ? ds.critSoft : ds.warnSoft,
            };
          }}
        >
          {badge.tone === 'crit' ? <BlockIcon aria-hidden sx={{ fontSize: 12 }} /> : <WarningIcon aria-hidden sx={{ fontSize: 12 }} />}
          {badge.text}
        </Box>
      )}
      {badge && (
        <Box component="span" id={descId} sx={srOnly}>
          {badge.detail}
        </Box>
      )}
    </ButtonBase>
  );
  return badge ? (
    <Tooltip title={badge.detail}>
      <span style={{ display: 'block', width: '100%' }}>{block}</span>
    </Tooltip>
  ) : (
    block
  );
}

/** `membershipId: ''`: atanmamış taslak. */
export type DraftEditing = { draft?: ShiftDraft; day: string; membershipId: string };

/** Taslak ekleme/düzenleme penceresi. Engel (Engelle kuralı, çakışma, izin) varsa sunucu reddeder. */
export function DraftDialog({ editing, branchId, people, onClose }: { editing: DraftEditing; branchId: string; people: StaffPerson[]; onClose(): void }) {
  const d = editing.draft;
  const [membershipId, setMember] = useState(editing.membershipId);
  const [day, setDay] = useState(editing.day);
  const [start, setStart] = useState(d ? timeOf(d.startsAt) : '09:00');
  const [end, setEnd] = useState(d ? timeOf(d.endsAt) : '17:00');
  const [note, setNote] = useState(d?.note ?? '');
  const save = useAccountMutation(
    (api, body: object) => (d ? api.patch<ShiftDraft>(`/shift-drafts/${d.id}`, body) : api.post<ShiftDraft>('/shift-drafts', body)),
    INVALIDATE,
  );
  const remove = useAccountMutation((api, id: string) => api.delete(`/shift-drafts/${id}`), INVALIDATE);

  function submit(e: FormEvent) {
    e.preventDefault();
    const { startsAt, endsAt } = shiftTimes(day, start, end);
    const body = { membershipId: membershipId || null, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), note: note.trim() };
    save.mutate(d ? body : { ...body, branchId }, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="draft-dialog-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="draft-dialog-title">{d ? 'Taslağı düzenle' : 'Taslak vardiya ekle'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select
              label="Kişi"
              value={membershipId}
              onChange={(e) => setMember(e.target.value)}
              helperText={membershipId ? undefined : 'Atanmamış taslak onayda açık vardiya olarak yayınlanır; personel başvurur.'}
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            >
              <MenuItem value="">Atanmamış (açık vardiya)</MenuItem>
              {people.map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.fullName}
                </MenuItem>
              ))}
            </TextField>
            <TextField type="date" label="Gün" value={day} onChange={(e) => setDay(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} required />
            <Stack direction="row" spacing={1}>
              <TextField fullWidth type="time" label="Başlangıç" value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} required />
              <TextField fullWidth type="time" label="Bitiş" value={end} onChange={(e) => setEnd(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} required />
            </Stack>
            <TextField label="Not" value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
            {d?.issues && (
              <>
                <ShiftIssueBox tone="block" title="Onayda yayınlanmaz" issues={d.issues.filter((i) => i.severity === 'BLOCK') as ShownIssue[]} />
                <ShiftIssueBox tone="warn" title="Bu taslaktaki uyarılar" issues={d.issues.filter((i) => i.severity === 'WARN') as ShownIssue[]} />
              </>
            )}
            <Typography variant="caption" color="text.secondary">
              Taslak, "Tümünü onayla" ile yayınlanana kadar personele görünmez ve bildirim gitmez.
            </Typography>
            {(save.error || remove.error) && <Alert severity="error">{errorText(save.error ?? remove.error)}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          {d && (
            <Button color="error" onClick={() => remove.mutate(d.id, { onSuccess: onClose })} disabled={remove.isPending} sx={{ mr: 'auto' }}>
              Taslağı sil
            </Button>
          )}
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !day || !start || !end}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
