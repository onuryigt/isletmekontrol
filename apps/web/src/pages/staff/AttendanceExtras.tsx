/**
 * Giriş-çıkış ekranının 41. aşama parçaları: ikinci onay sorusu, kiosk
 * koduyla giriş, gün içi talepler, fazla mesai bildirimi ve kayıt düzeltme
 * talebi. Ayrı dosyada durur; sayfa bunları tek satırla kullanır.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useState } from 'react';

import { ApiError } from '../../api/client';
import type { BreakAllowanceUsage, ConfirmRequired, CorrectionRow, OperationalKind, OperationalRequest, OvertimeRow } from '../../api/phase41';
import type { AttendanceMe, AttendanceRecord, QrScanResult } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { StatusBadge, type Status } from '../../components/ui';
import { fmtDate, fmtDay, timeOf } from '../../lib/format';
import { confirmRequired, minutesLabel, useCorrections, useMyOperationalRequests, useMyOvertime } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';
import { useSafePost } from '../../lib/safePost';
import { t, tx } from '../../i18n';

const KEYS = ['attendance-me', 'attendance', 'breaks', 'overtime', 'operational-requests', 'attendance-corrections'];
const TONE: Record<string, Status> = { PENDING: 'info', APPROVED: 'ahead', APPLIED: 'ahead', REJECTED: 'critical', EXPIRED: 'locked', CANCELLED: 'locked' };

const CONFIRM_TITLE: Record<ConfirmRequired['kind'], string> = { EARLY_IN: tx('Erken giriş'), LATE_OUT: tx('Geç çıkış'), EARLY_OUT: tx('Erken çıkış') };

export type ConfirmAnswer = { confirm: ConfirmRequired['kind']; overtime?: boolean; overtimeNote?: string };

/** İkinci onay: erken giriş, geç çıkış (fazla mesai seçeneğiyle) ve erken çıkış. */
export function SecondConfirmDialog({ need, busy, error, onConfirm, onClose }: { need: ConfirmRequired; busy?: boolean; error?: unknown; onConfirm(a: ConfirmAnswer): void; onClose(): void }) {
  const late = need.kind === 'LATE_OUT';
  const [overtime, setOvertime] = useState(true);
  const [note, setNote] = useState('');
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('{islem}: emin misiniz?', { islem: t(CONFIRM_TITLE[need.kind]) })}</DialogTitle>
      <DialogContent>
        {error && !confirmRequired(error) ? <ErrorAlert error={error} /> : null}
        <Typography>{need.message}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('Planlı vardiya: {baslangic} – {bitis}', { baslangic: timeOf(need.shift.startsAt), bitis: timeOf(need.shift.endsAt) })}
        </Typography>
        {late && (
          <>
            <FormControlLabel sx={{ mt: 1 }} control={<Checkbox checked={overtime} onChange={(e) => setOvertime(e.target.checked)} />} label={t('{minutesLabel} fazla mesai olarak bildir', { minutesLabel: minutesLabel(need.minutes) })} />
            {overtime && (
              <TextField fullWidth margin="dense" label={t('Fazla mesai notu')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} helperText={t('Yöneticiniz onaylayınca puantaja işlenir.')} />
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={busy} onClick={() => onConfirm({ confirm: need.kind, ...(late ? { overtime, overtimeNote: overtime && note.trim() ? note.trim() : undefined } : {}) })}>
          {need.kind === 'EARLY_IN' ? t('Evet, giriş yap') : t('Evet, çıkış yap')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Mola hakkı satırı: günlük hak, kullanılan ve kalan süre. */
export function AllowanceLine({ allowance }: { allowance?: BreakAllowanceUsage | null }) {
  if (!allowance || (allowance.dailyMinutes === null && allowance.maxBreaks === null)) return null;
  const total = allowance.dailyMinutes === null ? null : allowance.dailyMinutes + allowance.extraMinutes;
  const parts = [
    total !== null ? allowance.extraMinutes ? t('Bugünkü mola hakkı {sure} ({ek} ek onaylı)', { sure: minutesLabel(total), ek: minutesLabel(allowance.extraMinutes) }) : t('Bugünkü mola hakkı {sure}', { sure: minutesLabel(total) }) : null,
    total !== null ? (allowance.exceededMinutes > 0 ? t('{sure} aşıldı', { sure: minutesLabel(allowance.exceededMinutes) }) : t('kalan {sure}', { sure: minutesLabel(allowance.remainingMinutes ?? 0) })) : null,
    allowance.maxBreaks !== null ? t('{kullanilan}/{hak} mola', { kullanilan: allowance.usedCount, hak: allowance.maxBreaks + allowance.extraBreaks }) : null,
  ].filter(Boolean);
  return (
    <Typography variant="body2" color={allowance.exceededMinutes > 0 ? 'error.main' : allowance.exhausted ? 'warning.main' : 'text.secondary'} sx={{ mt: 1 }} role="status" aria-label={t('Mola hakkı')}>
      {parts.join(' · ')}
    </Typography>
  );
}

/** Kiosk kodunun sonucu: sayfalar aynı metni gösterir. */
export function scanResultText(r: QrScanResult): string {
  if (r.action === 'break-start') return t('Mola başladı');
  if (r.action === 'break-end') return t('Mola bitti');
  return r.action === 'in' ? t('Giriş yapıldı') : t('Çıkış yapıldı');
}

/** Kamerası olmayan telefon için: kiosktaki dört haneli kodla giriş, çıkış ya da mola. */
export function CodeEntry({ onResult, branchId }: { branchId?: string; onResult?(r: QrScanResult): void }) {
  const [code, setCode] = useState('');
  const [need, setNeed] = useState<(ConfirmRequired & { branchId?: string }) | null>(null);
  const [done, setDone] = useState<QrScanResult | null>(null);
  const send = useAccountMutation((api, body: object) => api.post<QrScanResult>('/attendance/code', body), KEYS);
  const finish = (r: QrScanResult) => {
    setNeed(null);
    setCode('');
    setDone(r);
    onResult?.(r);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setDone(null);
    if (code.length !== 4 || send.isPending) return;
    send.mutate({ code, branchId }, { onSuccess: finish, onError: (err) => {
      const confirmation = confirmRequired(err);
      setNeed(confirmation ? { ...confirmation, branchId } : null);
    } });
  };
  const locked = send.error instanceof ApiError && send.error.code === 'CODE_LOCKED';
  return (
    <Box component="form" onSubmit={submit} sx={{ mt: 2 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Kameranız yoksa kiosk ekranındaki dört haneli kodu yazın. Kod 20 saniyede bir yenilenir.')}
      </Typography>
      <Stack direction="row" spacing={1} justifyContent="center" alignItems="flex-start">
        <TextField
          size="small"
          label={t('Kiosk kodu')}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
          slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '\\d{4}', maxLength: 4, autoComplete: 'one-time-code', 'aria-label': t('Kiosk kodu') } }}
          sx={{ width: 140 }}
        />
        <Button type="submit" variant="outlined" disabled={code.length !== 4 || send.isPending}>
          {t('Kodu gönder')}
        </Button>
      </Stack>
      {send.error && !confirmRequired(send.error) && (
        <Alert severity={locked ? 'warning' : 'error'} sx={{ mt: 1, textAlign: 'left' }}>
          {send.error instanceof Error ? send.error.message : t('Kod gönderilemedi.')}
        </Alert>
      )}
      {done && !onResult && (
        <Alert severity="success" sx={{ mt: 1, textAlign: 'left' }}>
          {scanResultText(done)}.
        </Alert>
      )}
      {need && (
        <SecondConfirmDialog
          need={need}
          busy={send.isPending}
          error={send.error}
          onClose={() => setNeed(null)}
          onConfirm={(a) => send.mutate({ ticket: need.ticket, branchId: need.branchId, ...a }, { onSuccess: finish, onError: (err) => setNeed({ ...(confirmRequired(err) ?? need), branchId: need.branchId }) })}
        />
      )}
    </Box>
  );
}

const OP_KINDS: { kind: OperationalKind; label: string; minutes: 'required' | 'optional'; noteRequired: boolean; needs: 'break' | 'open' | 'none'; hint: string }[] = [
  { kind: 'BREAK_EXTENSION', label: tx('Molamı uzat'), minutes: 'required', noteRequired: false, needs: 'break', hint: tx('Süren molanıza ek süre isteyin. 15 dk içinde yanıtlanmazsa talep düşer.') },
  { kind: 'EXTRA_BREAK', label: tx('Ek mola iste'), minutes: 'required', noteRequired: false, needs: 'open', hint: tx('Mola hakkınız dolduysa ek mola isteyin. 30 dk içinde yanıtlanmazsa talep düşer.') },
  { kind: 'EARLY_LEAVE', label: tx('Erken çıkış izni iste'), minutes: 'optional', noteRequired: true, needs: 'open', hint: tx('Onaylanırsa erken çıkışta ayrıca onay sorulmaz.') },
  { kind: 'LATE_EXCUSE', label: tx('Gecikeceğimi bildir'), minutes: 'optional', noteRequired: true, needs: 'none', hint: tx('Vardiyanıza geç kalacaksanız nedenini yöneticinize iletin.') },
];

function OperationalDialog({ kind, branches, preferred, onClose }: { kind: OperationalKind; preferred?: string | null; branches: AttendanceMe['branches']; onClose(): void }) {
  const def = OP_KINDS.find((k) => k.kind === kind)!;
  const [minutes, setMinutes] = useState(def.minutes === 'required' ? '10' : '');
  const [note, setNote] = useState('');
  const [chosen, setBranchId] = useState(() => branches.find(b => b.id === preferred)?.id ?? '');
  const branchId = branches.length === 1 ? branches[0].id : branches.find(b => b.id === chosen)?.id ?? '';
  const missingBranch = def.needs === 'none' && !branchId;
  const safe = useSafePost();
  const m = useAccountMutation((api) => safe.post<OperationalRequest>(api, '/operational-requests', { kind, minutes: minutes ? Number(minutes) : undefined, note: note.trim() || undefined, branchId: def.needs === 'none' && branchId ? branchId : undefined }), KEYS);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!missingBranch && !m.isPending) m.mutate(undefined, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>{t(def.label)}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={m.error} />
          <Typography variant="body2" color="text.secondary">
            {t(def.hint)}
          </Typography>
          {def.needs === 'none' && branches.length > 1 && (
            <TextField select fullWidth margin="normal" label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} · {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField fullWidth margin="normal" type="number" label={def.minutes === 'required' ? t('Kaç dakika') : t('Kaç dakika (isteğe bağlı)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 480 } }} required={def.minutes === 'required'} />
          <TextField fullWidth margin="normal" multiline minRows={2} label={def.noteRequired ? t('Neden (zorunlu)') : t('Not')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} required={def.noteRequired} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={missingBranch || m.isPending || (def.noteRequired && note.trim().length < 3)}>
            {t('Talebi gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function DeclareOvertimeDialog({ records, onClose }: { records: AttendanceRecord[]; onClose(): void }) {
  const [recordId, setRecordId] = useState(records[0]?.id ?? '');
  const [minutes, setMinutes] = useState('30');
  const [note, setNote] = useState('');
  const m = useAccountMutation((api) => api.post<OvertimeRow>('/overtime/declare', { attendanceRecordId: recordId, minutes: Number(minutes), note: note.trim() || undefined }), KEYS);
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <DialogTitle>{t('Fazla mesai bildir')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={m.error} />
          <TextField select fullWidth margin="normal" label={t('Hangi gün')} value={recordId} onChange={(e) => setRecordId(e.target.value)} required>
            {records.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {fmtDay(r.clockInAt)} · {timeOf(r.clockInAt)} – {r.clockOutAt ? timeOf(r.clockOutAt) : ''} · {r.branchName}
              </MenuItem>
            ))}
          </TextField>
          <TextField fullWidth margin="normal" type="number" label={t('Fazla mesai (dk)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 960 } }} required />
          <TextField fullWidth margin="normal" multiline minRows={2} label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} helperText={t('Yöneticiniz onaylayınca puantaja işlenir.')} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={m.isPending || !recordId || !Number(minutes)}>
            {t('Bildir')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** `datetime-local` alanının beklediği yerel biçim. */
export const localInput = (v: string | Date) => {
  const d = new Date(v);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function CorrectionDialog({ records, branches, onClose }: { records: AttendanceRecord[]; branches: AttendanceMe['branches']; onClose(): void }) {
  const [recordId, setRecordId] = useState('');
  const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : '');
  const [inAt, setInAt] = useState('');
  const [outAt, setOutAt] = useState('');
  const [reason, setReason] = useState('');
  const m = useAccountMutation(
    (api) =>
      api.post<CorrectionRow>('/attendance-corrections', {
        attendanceRecordId: recordId || undefined,
        branchId: !recordId && branchId ? branchId : undefined,
        clockInAt: new Date(inAt).toISOString(),
        clockOutAt: outAt ? new Date(outAt).toISOString() : undefined,
        reason: reason.trim(),
      }),
    KEYS,
  );
  const pick = (id: string) => {
    setRecordId(id);
    const r = records.find((x) => x.id === id);
    setInAt(r ? localInput(r.clockInAt) : '');
    setOutAt(r?.clockOutAt ? localInput(r.clockOutAt) : '');
  };
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <DialogTitle>{t('Kayıt düzeltme iste')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={m.error} />
          <TextField select fullWidth margin="normal" label={t('Kayıt')} value={recordId} onChange={(e) => pick(e.target.value)}>
            <MenuItem value="">{t('Eksik kayıt (hiç giriş yapmadım)')}</MenuItem>
            {records.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {fmtDay(r.clockInAt)} · {timeOf(r.clockInAt)} – {r.clockOutAt ? timeOf(r.clockOutAt) : t('çıkış yok')}
              </MenuItem>
            ))}
          </TextField>
          {!recordId && branches.length > 1 && (
            <TextField select fullWidth margin="normal" label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} · {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField fullWidth margin="normal" type="datetime-local" label={t('Doğru giriş saati')} value={inAt} onChange={(e) => setInAt(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} required />
          <TextField fullWidth margin="normal" type="datetime-local" label={t('Doğru çıkış saati')} value={outAt} onChange={(e) => setOutAt(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField fullWidth margin="normal" multiline minRows={2} label={t('Neden (zorunlu)')} value={reason} onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} required helperText={t('Yöneticiniz onaylayınca kayıt düzeltilir; eski ve yeni saatler geçmişte saklanır.')} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={m.isPending || !inAt || reason.trim().length < 3}>
            {t('Talebi gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Giriş-çıkış ekranının alt bölümü: talepler, fazla mesai ve düzeltme. */
export function AttendanceExtras({ me, selectedBranchId }: { me: AttendanceMe; selectedBranchId?: string }) {
  const requests = useMyOperationalRequests();
  const overtime = useMyOvertime();
  const corrections = useCorrections({});
  const [op, setOp] = useState<OperationalKind | null>(null);
  const [declare, setDeclare] = useState(false);
  const [correct, setCorrect] = useState(false);
  const cancelOp = useAccountMutation((api, id: string) => api.post(`/operational-requests/${id}/cancel`), KEYS);
  const cancelOt = useAccountMutation((api, id: string) => api.post(`/overtime/${id}/cancel`), KEYS);
  const cancelCo = useAccountMutation((api, id: string) => api.post(`/attendance-corrections/${id}/cancel`), KEYS);

  const closed = me.recent.filter((r) => r.clockOutAt && !r.missingClockOut);
  const usable = OP_KINDS.filter((k) => (k.needs === 'break' ? !!me.open?.openBreak : k.needs === 'open' ? !!me.open : me.branches.length > 0));
  const ops = (requests.data ?? []).slice(0, 5);
  const ots = (overtime.data ?? []).slice(0, 5);
  const cos = (corrections.data ?? []).filter((c) => c.own && c.status !== 'APPLIED').slice(0, 5);

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" fontWeight={700}>
          {t('Talepler')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Gün içi talepler yöneticinizin onay kutusuna düşer; yanıtı bildirimle gelir.')}
        </Typography>
        <ErrorAlert error={cancelOp.error ?? cancelOt.error ?? cancelCo.error} />
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {usable.map((k) => (
            <Button key={k.kind} size="small" variant="outlined" onClick={() => setOp(k.kind)}>
              {t(k.label)}
            </Button>
          ))}
          <Button size="small" variant="outlined" onClick={() => setDeclare(true)} disabled={closed.length === 0}>
            {t('Fazla mesai bildir')}
          </Button>
          <Button size="small" variant="outlined" onClick={() => setCorrect(true)} disabled={me.branches.length === 0}>
            {t('Kayıt düzeltme iste')}
          </Button>
        </Stack>

        {ops.length + ots.length + cos.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {t('Açık ya da yakın zamanda sonuçlanan talebiniz yok.')}
          </Typography>
        ) : (
          <List dense disablePadding sx={{ mt: 1 }} aria-label={t('Taleplerim')}>
            {ops.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider component="li" />}
                <ListItem disableGutters secondaryAction={r.canCancel ? <Button size="small" onClick={() => cancelOp.mutate(r.id)} disabled={cancelOp.isPending}>{t('Geri çek')}</Button> : undefined}>
                  <ListItemText
                    primary={`${r.kindLabel}${r.minutes ? ` · ${minutesLabel(r.minutes)}` : ''}${r.status === 'APPROVED' && r.grantedMinutes && r.grantedMinutes !== r.minutes ? t(' (onaylanan {minutesLabel})', { minutesLabel: minutesLabel(r.grantedMinutes) }) : ''}`}
                    secondary={`${fmtDate(r.workDate)}${r.decisionNote ? ` · ${r.decisionNote}` : ''}`}
                  />
                  <Box sx={{ mr: r.canCancel ? 10 : 0 }}>
                    <StatusBadge status={TONE[r.status] ?? 'info'} label={r.statusLabel} />
                  </Box>
                </ListItem>
              </Box>
            ))}
            {ots.map((r) => (
              <Box key={r.id}>
                <Divider component="li" />
                <ListItem disableGutters secondaryAction={r.canCancel ? <Button size="small" onClick={() => cancelOt.mutate(r.id)} disabled={cancelOt.isPending}>{t('Geri çek')}</Button> : undefined}>
                  <ListItemText
                    primary={t('Fazla mesai · {minutesLabel}{deger}', { minutesLabel: minutesLabel(r.declaredMinutes), deger: r.adjusted ? ` (onaylanan ${minutesLabel(r.approvedMinutes ?? 0)})` : '' })}
                    secondary={`${fmtDate(r.workDate)}${r.decisionNote ? ` · ${r.decisionNote}` : ''}`}
                  />
                  <Box sx={{ mr: r.canCancel ? 10 : 0 }}>
                    <StatusBadge status={TONE[r.status] ?? 'info'} label={r.statusLabel} />
                  </Box>
                </ListItem>
              </Box>
            ))}
            {cos.map((r) => (
              <Box key={r.id}>
                <Divider component="li" />
                <ListItem disableGutters secondaryAction={r.canCancel ? <Button size="small" onClick={() => cancelCo.mutate(r.id)} disabled={cancelCo.isPending}>{t('Geri çek')}</Button> : undefined}>
                  <ListItemText primary={t('Kayıt düzeltme · {deger}', { deger: r.newValues?.clockInAt ? `${fmtDay(r.newValues.clockInAt)} ${timeOf(r.newValues.clockInAt)}` : '' })} secondary={`${r.reason}${r.decisionNote ? ` · ${r.decisionNote}` : ''}`} />
                  <Box sx={{ mr: r.canCancel ? 10 : 0 }}>
                    <StatusBadge status={TONE[r.status] ?? 'info'} label={r.statusLabel} />
                  </Box>
                </ListItem>
              </Box>
            ))}
          </List>
        )}
      </CardContent>
      {op && <OperationalDialog preferred={me.open?.branchId ?? selectedBranchId ?? me.suggestedBranchId} kind={op} branches={me.open ? me.branches.filter(b => b.id === me.open?.branchId) : me.branches} onClose={() => setOp(null)} />}
      {declare && <DeclareOvertimeDialog records={closed} onClose={() => setDeclare(false)} />}
      {correct && <CorrectionDialog records={me.recent} branches={me.branches} onClose={() => setCorrect(false)} />}
    </Card>
  );
}
