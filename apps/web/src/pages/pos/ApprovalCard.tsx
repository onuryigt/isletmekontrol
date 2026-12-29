import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from './NoteKeyboard';
import { useMemo, useState } from 'react';
import { errorText } from '../../components/common';
import { fmtRecordedMoney } from '../../lib/format';
import { countdownText } from '../../lib/posPanel';
import { actions, channels, dailyText, type Decide, failures, type RequestRow, states, waitingForVoid, waitText } from './approvals';
import { tx } from '../../i18n';
import { useSharedLocale, useSharedText } from './terminalLanguage';
import { useClock } from './hooks';

const paymentStates: Record<string, string> = {
  SUCCESS: tx('Alındı'), FAILED: tx('Başarısız'), VOIDED: tx('Silindi'), PENDING: tx('Bekliyor'), PENDING_DEVICE_VOID: states.WAITING_POS, RETURNED: tx('İade edildi'),
};

export function ApprovalCard({ row: r, decide, expanded, onToggle, cancel, withdraw, pin }: {
  row: RequestRow; decide: Decide; expanded: boolean; onToggle(): void; cancel?: boolean; withdraw?(): Promise<void>; pin?(): void;
}) {
  const t = useSharedText();
  const locale = useSharedLocale();
  const s = r.snapshot;
  const money = (value: number) => fmtRecordedMoney(value, s?.currency);
  const pointsBack = r.action === 'REFUND' && !!s?.payments.some(p => p.kind === 'LOYALTY' && p.requestedRefund);
  const now = useClock().getTime();
  // Sunucunun ölçtüğü bekleme süresine satırın geldiği andan beri geçen süre eklenir.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loadedAt = useMemo(() => Date.now(), [r.waitedSeconds]);
  const [note, setNote] = useState('');
  const [reject, setReject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = r.decision === 'PENDING';
  const expired = pending && Date.parse(r.expiresAt) <= now;
  const time = (date?: string) => date ? new Date(date).toLocaleString(locale, { timeZone: 'Europe/Istanbul' }) : '';
  async function send(decision: string) {
    setBusy(true);
    setError('');
    try {
      if (decision === 'WITHDRAWN') await withdraw?.();
      else await decide(r.id, decision, note);
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); setReject(false); }
  }
  if (r.hidden) return <Stack component="article" sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
    <Typography>{t(actions[r.action])} · {t('Tutar gizli', 'Amount hidden')}</Typography>
  </Stack>;
  return <Stack component="article" spacing={1} sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', overflowWrap: 'anywhere' }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap">
      <Typography fontWeight={700}>{t(actions[r.action])} · {money(r.amount)}{pointsBack && ` (${t('puan dahil', 'points included')})`}</Typography>
      <Chip color={expired || r.failureCode ? 'error' : pending ? 'warning' : 'default'} label={t(expired ? states.EXPIRED : states[r.decision] ?? '')} />
    </Stack>
    {waitingForVoid(r) && <Chip label={t(states.WAITING_POS)} />}
    {r.result && <Alert severity={r.failureCode ? 'error' : 'success'}>{t(states[r.result] ?? '')} {r.failureCode && t(failures[r.failureCode] ?? '')}</Alert>}
    {r.action === 'REFUND' && r.decision === 'APPROVED' && !r.failureCode && <Chip label={r.result ? t('İade izni verildi') : t('İade sonucu bekleniyor')} />}
    {s && <Typography>{s.branchName} · {s.tableName || s.terminalName} · #{s.number}</Typography>}
    <Typography variant="body2">{r.summary}</Typography>
    <Typography variant="body2" color="text.secondary">{r.requesterName} · {time(r.createdAt)}</Typography>
    {pending && !expired && r.waitedSeconds != null && <Stack direction="row" spacing={1} alignItems="center">
      <Chip size="small" color={r.longWait ? 'error' : 'default'} variant={r.longWait ? 'filled' : 'outlined'} label={waitText(r.waitedSeconds, now - loadedAt, t)} />
      {r.longWait && <Typography variant="body2" color="error.main" fontWeight={600}>{t('Uzun süredir bekliyor')}</Typography>}
    </Stack>}
    {pending && !expired && <Typography color="warning.main" fontWeight={600}>
      {r.smsSentAt ? t('SMS gönderildi') : r.scheduled ? t('Zamanlanmış onay bekliyor') : t('Onay bekliyor')} · {countdownText(r.expiresAt, now)}
      {r.smsAt && !r.smsSentAt && r.smsAt !== r.expiresAt && ' · ' + t('SMS yedeği') + ' ' + countdownText(r.smsAt, now)}
    </Typography>}
    {s && <Button sx={{ minHeight: 48 }} aria-expanded={expanded} onClick={onToggle}>{expanded ? t('Ayrıntıyı kapat', 'Hide details') : t('Talep ayrıntısı', 'Request details')}</Button>}
    {expanded && s && <>
      {s.suspicious && <Alert severity="warning">{t('Şüpheli işlem', 'Suspicious transaction')}</Alert>}
      <Typography>{t('Talep anı')} · {t('sürüm {n}', { n: s.version })} · {money(s.total)}</Typography>
      {(s.targetTable || s.targetNumber) && <Typography fontWeight={600}>
        {t('Hedef')} · {s.targetTable} {s.targetNumber && `#${s.targetNumber} · ${t('sürüm {n}', { n: s.targetVersion ?? '' })} · ${money(s.targetTotal ?? 0)}`}
      </Typography>}
      {s.lines.map(l => <Box key={l.id} sx={{ display: 'flex', justifyContent: 'space-between', fontWeight: l.selected ? 700 : 400 }}>
        <span>{l.quantity} × {l.name}{!!l.requestedQuantity && ` · ${t('İstenen')} ${l.requestedQuantity}`}{!!l.refundedQuantity && ` · ${t('İade edilen')} ${l.refundedQuantity}`}</span><span>{money(l.unitPrice)}</span>
      </Box>)}
      <Typography>{t('Adisyon indirimi')} {money(s.discountTotal)}</Typography>
      {s.paid != null && <Typography>{t('Ödenen')} {money(s.paid)} · {t('Bekleyen')} {money(s.pending ?? 0)}</Typography>}
      {s.payments.map(p => <Typography key={p.id} fontWeight={p.selected ? 700 : 400}>
        {p.selected && t('Seçilen ödeme') + ' · '}{p.name} · {money(p.amount)}
        {p.status && ' · ' + t(paymentStates[p.status] ?? p.status)}{!!p.refunded && ' · ' + t('İade') + ' ' + money(p.refunded)}
        {!!p.requestedRefund && ' · ' + (p.kind === 'LOYALTY' ? t('Puan olarak dönecek', 'Returned as points') : t('İade talebi')) + ' ' + money(p.requestedRefund)}
      </Typography>)}
      {r.action === 'REFUND' && s.refundable != null && <Alert severity="info">
        {t('İade edilebilir')} {money(s.refundable)} · {t('Önceki iade')} {money(s.refunded ?? 0)} · {s.restock ? t('Stoğa dönecek') : t('Stoğa dönmeyecek')}
      </Alert>}
      {s.unitPrice != null && <Typography>{t('Yeni birim fiyat')} {money(s.unitPrice)}</Typography>}
      {s.discountValue != null && <Typography>{t('İstenen indirim')} {s.discountType === 'PERCENT' ? '%' + s.discountValue / 100 : money(s.discountValue)}</Typography>}
      <Typography>{[s.reason, s.note].filter(Boolean).join(' · ')}</Typography>
      <Typography variant="body2">{t('Bugünkü iptal ve zayi')} · {dailyText(s.voids, t)}<br />{t('Bugünkü ikram')} · {dailyText(s.treats, t)}</Typography>
      {r.decidedAt && <Typography>{r.decidedName} · {t(channels[r.decidedVia ?? ''] ?? '')} · {time(r.decidedAt)}<br />{r.decisionNote}</Typography>}
      {pending && !expired && r.canDecide && <>
        <NoteKeyboard value={note} onChange={setNote} label={t('Karar notu', 'Decision note')} maxLength={500} disabled={busy}>
          <TextField label={t('Karar notu', 'Decision note')} value={note} onChange={e => setNote(e.target.value)} inputProps={{ maxLength: 500 }} helperText={r.action === 'WASTE' ? t('Zayi onayında zorunlu') : note.length + ' / 500'} />
        </NoteKeyboard>
        <Stack direction="row" spacing={1}>
          <Button disabled={busy || (r.action === 'WASTE' && !note.trim())} fullWidth variant="contained" sx={{ minHeight: 48 }} onClick={() => void send('APPROVED')}>{t('Onayla', 'Approve')}</Button>
          <Button disabled={busy} fullWidth color="error" variant="outlined" onClick={() => setReject(true)}>{t('Reddet', 'Reject')}</Button>
        </Stack>
        {cancel && <Button disabled={busy} onClick={() => void send('CANCELED')}>{t('Talebi iptal et', 'Cancel request')}</Button>}
      </>}
    </>}
    {pending && !expired && withdraw && <Button disabled={busy} onClick={() => void send('WITHDRAWN')}>{t('Geri çek', 'Withdraw')}</Button>}
    {pending && !expired && pin && <Button onClick={pin}>{t('Yerinde PIN ile onayla', 'Approve with PIN')}</Button>}
    {error && <Alert severity="error">{error}</Alert>}
    <Dialog open={reject && pending && !expired} onClose={() => setReject(false)}>
      <DialogTitle>{t('Talep reddedilsin mi?', 'Reject this request?')}</DialogTitle>
      <DialogContent>{t('İşlem satış ekranında uygulanmayacak.', 'The change will not be applied to the ticket.')}</DialogContent>
      <DialogActions><Button onClick={() => setReject(false)}>{t('Vazgeç', 'Cancel')}</Button><Button disabled={busy} color="error" onClick={() => void send('REJECTED')}>{t('Reddetmeyi doğrula', 'Confirm rejection')}</Button></DialogActions>
    </Dialog>
  </Stack>;
}
