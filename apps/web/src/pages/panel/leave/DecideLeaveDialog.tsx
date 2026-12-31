import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import type { Leave } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { ShiftIssueBox } from '../../../components/ShiftIssues';
import { fmtDay, LEAVE_TYPE_LABEL } from '../../../lib/format';
import { LEAVE_KEYS, openGaps, useLeaveImpact, type FreedShift, type LeaveImpact } from '../../../lib/leaveTerms';
import { useAccountMutation } from '../../../lib/queries';
import { hoursText, shiftWarningConflict } from '../../../lib/shiftIssues';
import { leaveRange } from '../../staff/MyLeavePage';
import { t } from '../../../i18n';

export type Deciding = { leave: Leave; decision: 'APPROVED' | 'REJECTED' };
type Decided = { keptShifts?: { id: string }[] };

/** İzin kararı. Onayda boşalan vardiyalar görünür; yerine seçilen kişi onayla birlikte yazılır. */
export function DecideLeaveDialog({ deciding, onClose, onDone }: { deciding: Deciding; onClose(): void; onDone(kept: number): void }) {
  const { leave, decision } = deciding;
  const approve = decision === 'APPROVED';
  const [note, setNote] = useState('');
  const [picks, setPicks] = useState<Record<string, string>>({});
  // Yetenek bayrağı: eski sunucuda uç yoksa pencere bugünkü gibi çalışır.
  const impact = useLeaveImpact(leave.id, approve && !!leave.shiftConflicts);
  const decide = useAccountMutation((api, body: object) => api.post<Decided>(`/leaves/${leave.id}/decide`, body), LEAVE_KEYS);
  const needsReason = !approve && !!leave.rejectReasonRequired;
  const warned = shiftWarningConflict(decide.error);

  const submit = () => {
    const cover = (impact.data?.shifts ?? [])
      .filter((s) => picks[s.id])
      .map((s) => ({
        shiftId: s.id,
        membershipId: picks[s.id],
        ...(warned || s.candidates.find((c) => c.membershipId === picks[s.id])?.warnings.length ? { allowWarnings: true } : {}),
      }));
    decide.mutate(
      { decision, note: note.trim() || undefined, ...(cover.length ? { cover } : {}) },
      { onSuccess: (r) => { onDone(approve ? (r?.keptShifts?.length ?? 0) : 0); onClose(); } },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth={approve && leave.shiftConflicts ? 'sm' : 'xs'} fullWidth>
      <DialogTitle>{approve ? t('İzni onayla') : t('İzni reddet')}</DialogTitle>
      <DialogContent>
        {!warned && <ErrorAlert error={decide.error} />}
        <Typography sx={{ mb: 2 }}>
          {leave.personName} · {t(LEAVE_TYPE_LABEL[leave.type])} · {leaveRange(leave)}
        </Typography>
        {impact.isFetching && !impact.data && (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
            <CircularProgress size={18} aria-hidden />
            <Typography variant="body2" color="text.secondary">{t('Vardiyalara bakılıyor…')}</Typography>
          </Stack>
        )}
        {impact.data && (
          <ImpactPart
            impact={impact.data}
            picks={picks}
            onPick={(id, who) => {
              decide.reset();
              setPicks((p) => ({ ...p, [id]: who }));
            }}
          />
        )}
        {warned && (
          <Box sx={{ mb: 2 }}>
            <ShiftIssueBox tone="warn" title={t('Kaydetmeden önce bakın')} issues={warned} />
          </Box>
        )}
        <TextField
          fullWidth
          label={approve ? t('Not (isteğe bağlı)') : needsReason ? t('Neden') : t('Neden (isteğe bağlı)')}
          required={needsReason}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          multiline
          minRows={2}
          helperText={t('Kişiye bildirimle gider.')}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Vazgeç')}</Button>
        <Button variant="contained" color={approve ? 'success' : 'error'} disabled={decide.isPending || (needsReason && !note.trim())} onClick={submit}>
          {!approve ? t('Reddet') : warned ? t('Yine de onayla') : t('Onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ImpactPart({ impact, picks, onPick }: { impact: LeaveImpact; picks: Record<string, string>; onPick(shiftId: string, membershipId: string): void }) {
  if (!impact.shifts.length) return null;
  const more = impact.shiftCount - impact.shifts.length;
  const gaps = openGaps(impact, picks);
  return (
    <Box component="section" aria-label={t('Onaylarsanız boşalan vardiyalar')} sx={{ mb: 2.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Onaylarsanız boşalan vardiyalar')}</Typography>
      <Stack spacing={1.5}>
        {impact.shifts.map((s) => (
          <ShiftRow key={s.id} shift={s} picked={picks[s.id] ?? ''} onPick={(who) => onPick(s.id, who)} />
        ))}
      </Stack>
      {more > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('{n} vardiya daha var. Onları vardiya planından düzenleyin.', { n: more })}
        </Typography>
      )}
      {gaps.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          {t('Yerine kimse yazılmazsa eksik kalan saatler:')}
          <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5 }}>
            {gaps.map((g, i) => (
              <li key={i}>
                {t('{gun} {saat}: en az {gerekli} kişi gerekli, {kalan} kişi kalır', { gun: fmtDay(`${g.day}T12:00:00`), saat: `${g.start}–${g.end}`, gerekli: g.required, kalan: g.after })}
              </li>
            ))}
          </Box>
        </Alert>
      )}
    </Box>
  );
}

function ShiftRow({ shift: s, picked, onPick }: { shift: FreedShift; picked: string; onPick(membershipId: string): void }) {
  const chosen = s.candidates.find((c) => c.membershipId === picked);
  const label = `${fmtDay(`${s.day}T12:00:00`)} ${s.start}–${s.end}`;
  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 2 }} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Box>
          <Typography>{label}</Typography>
          <Typography variant="body2" color="text.secondary">{s.branchName}</Typography>
        </Box>
        {s.candidates.length > 0 ? (
          <TextField
            select
            size="small"
            label={t('Yerine')}
            value={picked}
            onChange={(e) => onPick(e.target.value)}
            sx={{ width: { xs: '100%', sm: 260 } }}
            slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true, renderValue: () => chosen?.personName ?? t('Şimdilik kimse'), SelectDisplayProps: { 'aria-label': t('{vardiya} yerine', { vardiya: label }) } } }}
          >
            <MenuItem value="">{t('Şimdilik kimse')}</MenuItem>
            {s.candidates.map((c) => (
              <MenuItem key={c.membershipId} value={c.membershipId} sx={{ whiteSpace: 'normal' }}>
                <Box>
                  <Typography>{c.personName}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[
                      c.weekMinutes ? t('bu hafta {saat}', { saat: hoursText(c.weekMinutes) }) : t('bu hafta vardiyası yok'),
                      c.leavePending ? t('o gün izin istedi') : null,
                      c.warnings.length ? t('{length} uyarı', { length: c.warnings.length }) : null,
                    ].filter(Boolean).join(' · ')}
                  </Typography>
                </Box>
              </MenuItem>
            ))}
          </TextField>
        ) : (
          s.canCover && <Typography variant="body2" color="text.secondary">{t('Bu saatte uygun kişi yok')}</Typography>
        )}
      </Stack>
      {!!chosen?.warnings.length && (
        <Box sx={{ mt: 1 }}>
          <ShiftIssueBox tone="warn" title={t('Kaydetmeden önce bakın')} issues={chosen.warnings} />
        </Box>
      )}
    </Box>
  );
}
