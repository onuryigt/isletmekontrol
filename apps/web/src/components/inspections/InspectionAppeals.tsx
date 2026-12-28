/**
 * Denetim itirazı (docs/sozlesme/denetim-itirazi.md): şube tamamlanan
 * denetime gerekçeyle itiraz eder, denetimi yapmayan bir yönetici karar
 * verir. Kabulde yanıtlar düzeltilir ve puan yenilenir; eski değerler
 * burada görünmeye devam eder. Panelde ve telefonda aynı bölüm.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { answerText, APPEAL_BADGE, appealValueText, INSPECTION_INVALIDATE, type InspectionAnswer, type InspectionAppeal, type InspectionDetail, pctText } from '../../lib/inspections';
import { readDecimal } from '../../lib/numberInput';
import { useAccountMutation } from '../../lib/queries';
import { ConfirmDialog, ErrorAlert } from '../common';
import { SectionCard, StatusBadge } from '../ui';

const NOTE_MIN = 3;
const NOTE_MAX = 2000;
const wide = { minHeight: 44 };

const passText = (passed: boolean | null) => (passed ? t('Geçti') : t('Kaldı|sınav'));

/** İtiraz bu arada başkasınca sonuçlandırıldı: pencere kapanır, denetim yenilenir, neden yazılır. */
const changedMeanwhile = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 409;

function AppealDialog({ d, onClose, onSent, onError }: { d: InspectionDetail; onClose(): void; onSent(deciders: number): void; onError(e: unknown): void }) {
  const [reason, setReason] = useState('');
  const [all, setAll] = useState(!d.answers.some((a) => a.passed === false));
  const [picked, setPicked] = useState<Record<string, string>>({});
  const send = useAccountMutation((api, body: object) => api.post<{ deciders: number }>(`/inspections/${d.id}/appeals`, body), INSPECTION_INVALIDATE);
  const rows = d.answers.filter((a) => all || a.passed === false || a.id in picked);
  const toggle = (id: string) =>
    setPicked((p) => {
      const { [id]: had, ...rest } = p;
      return had === undefined ? { ...p, [id]: '' } : rest;
    });
  const submit = () =>
    send.mutate(
      { reason: reason.trim(), items: Object.entries(picked).map(([answerId, note]) => ({ answerId, ...(note.trim() && { note: note.trim() }) })) },
      { onSuccess: (r) => onSent(r.deciders), onError },
    );
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Denetime itiraz et')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('İtirazı denetimi yapmayan bir yönetici karara bağlar. Karar verilene kadar puan değişmez.')}
          </Typography>
          <TextField label={t('İtiraz gerekçesi')} value={reason} onChange={(e) => setReason(e.target.value)} required fullWidth multiline minRows={2} autoFocus slotProps={{ htmlInput: { maxLength: NOTE_MAX } }} />
          <Box role="group" aria-label={t('İtiraz edilen maddeler')}>
            <Typography variant="subtitle2">{t('İtiraz edilen maddeler')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Madde seçmezseniz itiraz denetimin bütününe yapılır.')}
            </Typography>
            {rows.map((a) => (
              <Box key={a.id}>
                <FormControlLabel
                  sx={wide}
                  control={<Checkbox checked={a.id in picked} onChange={() => toggle(a.id)} />}
                  label={`${a.sortOrder}. ${a.text} · ${answerText(a)}`}
                />
                {a.id in picked && (
                  <TextField
                    label={t('{sira}. madde için not', { sira: a.sortOrder })}
                    value={picked[a.id]}
                    onChange={(e) => setPicked((p) => ({ ...p, [a.id]: e.target.value }))}
                    fullWidth
                    size="small"
                    sx={{ mt: 1, mb: 1 }}
                    slotProps={{ htmlInput: { maxLength: 1000 } }}
                  />
                )}
              </Box>
            ))}
            {d.answers.some((a) => a.passed === false) && d.answers.some((a) => a.passed !== false) && (
              <FormControlLabel sx={wide} control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />} label={t('Uygun maddeleri de göster')} />
            )}
          </Box>
          <ErrorAlert error={send.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={send.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={submit} disabled={send.isPending || reason.trim().length < NOTE_MIN}>
          {t('İtirazı gönder')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Kararda düzeltilen yanıtın taslağı: seçim (`na`, `yes`, `no`, 1-5) ya da yazılan değer. */
interface Draft {
  na: boolean;
  value: string;
}

const draftOf = (a: InspectionAnswer): Draft => ({
  na: a.na,
  value: a.na
    ? ''
    : a.answerType === 'YES_NO'
      ? a.yes === null ? '' : a.yes ? 'yes' : 'no'
      : a.answerType === 'SCALE'
        ? String(a.scale ?? '')
        : a.answerType === 'NUMBER'
          ? String(a.number ?? '').replace('.', ',')
          : (a.textValue ?? ''),
});

/** Sunucuya gidecek yanıt; değer eksik ya da okunamıyorsa null. */
function correction(a: InspectionAnswer, v: Draft): object | null {
  if (v.na) return { answerId: a.id, na: true };
  const value = v.value.trim();
  if (!value) return null;
  if (a.answerType === 'YES_NO') return { answerId: a.id, yes: value === 'yes' };
  if (a.answerType === 'SCALE') return { answerId: a.id, scale: Number(value) };
  if (a.answerType === 'TEXT') return { answerId: a.id, textValue: value };
  const number = readDecimal(value, 2);
  return number === null ? null : { answerId: a.id, number };
}

const sameDraft = (a: InspectionAnswer, v: Draft) => {
  const now = draftOf(a);
  return now.na === v.na && (v.na || now.value.trim() === v.value.trim());
};

function AnswerEditor({ a, note, value, onChange }: { a: InspectionAnswer; note: string | null; value: Draft; onChange(v: Draft): void }) {
  const label = t('{sira}. madde: yeni yanıt', { sira: a.sortOrder });
  const choices = a.answerType === 'YES_NO' ? [['yes', t('Evet')], ['no', t('Hayır')]] : a.answerType === 'SCALE' ? ['1', '2', '3', '4', '5'].map((n) => [n, n]) : null;
  const invalid = !value.na && !sameDraft(a, value) && correction(a, value) === null;
  return (
    <Box sx={{ py: 1.25 }}>
      <Typography variant="body2" fontWeight={600}>
        {a.sortOrder}. {a.text}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Denetçinin yanıtı: {yanit}', { yanit: answerText(a) })}
        {a.note ? ` · ${t('Not: {not}', { not: a.note })}` : ''}
      </Typography>
      {note && <Typography variant="body2">{t('İtiraz notu: {not}', { not: note })}</Typography>}
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="flex-start" sx={{ mt: 1 }}>
        {choices ? (
          <ToggleButtonGroup exclusive value={value.na ? 'na' : value.value} onChange={(_, v: string | null) => v && onChange(v === 'na' ? { na: true, value: '' } : { na: false, value: v })} aria-label={label} sx={{ flexWrap: 'wrap' }}>
            {choices.map(([key, text]) => (
              <ToggleButton key={key} value={key} sx={{ minWidth: 48, minHeight: 44 }}>
                {text}
              </ToggleButton>
            ))}
            {a.allowNa && (
              <ToggleButton value="na" sx={wide}>
                {t('Uygulanmaz')}
              </ToggleButton>
            )}
          </ToggleButtonGroup>
        ) : (
          <>
            <TextField
              size="small"
              label={label}
              value={value.value}
              disabled={value.na}
              onChange={(e) => onChange({ na: false, value: e.target.value })}
              error={invalid}
              helperText={invalid ? (a.answerType === 'NUMBER' ? t('Sayı girin (ör. 3,5).') : t('Yanıtı yazın.')) : undefined}
              multiline={a.answerType === 'TEXT'}
              sx={{ flex: '1 1 200px' }}
              slotProps={{
                htmlInput: a.answerType === 'NUMBER' ? { inputMode: 'decimal' } : { maxLength: 1000 },
                input: { endAdornment: a.numberUnit ? <Typography variant="body2">{a.numberUnit}</Typography> : undefined },
              }}
            />
            {a.allowNa && (
              <ToggleButton value="na" selected={value.na} onChange={() => onChange(value.na ? draftOf({ ...a, na: false }) : { na: true, value: '' })} sx={wide}>
                {t('Uygulanmaz')}
              </ToggleButton>
            )}
          </>
        )}
      </Stack>
    </Box>
  );
}

interface Decision {
  status: 'ACCEPTED' | 'REJECTED';
  scoreBefore: number | null;
  scoreAfter: number | null;
  passedAfter: boolean | null;
  openTaskIds: string[];
}

function DecideDialog({ d, appeal, onClose, onDecided, onError }: { d: InspectionDetail; appeal: InspectionAppeal; onClose(): void; onDecided(r: Decision): void; onError(e: unknown): void }) {
  const [accept, setAccept] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [all, setAll] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const decide = useAccountMutation((api, body: object) => api.post<Decision>(`/inspections/${d.id}/appeals/${appeal.id}/decide`, body), INSPECTION_INVALIDATE);
  const appealed = new Map(appeal.items.map((i) => [i.answerId, i.note]));
  const main = d.answers.filter((a) => (appealed.size ? appealed.has(a.id) : a.passed === false));
  const rows = all || !main.length ? d.answers : d.answers.filter((a) => main.includes(a) || a.id in drafts);
  const changed = d.answers.filter((a) => drafts[a.id] && !sameDraft(a, drafts[a.id]));
  const answers = changed.map((a) => correction(a, drafts[a.id]));
  const ready = note.trim().length >= NOTE_MIN && (accept === false || (accept === true && answers.length > 0 && answers.every(Boolean)));
  return (
    <Dialog open onClose={decide.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('İtirazı karara bağla')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2">{appeal.reason}</Typography>
          <ToggleButtonGroup exclusive fullWidth value={accept} onChange={(_, v: boolean | null) => v !== null && setAccept(v)} aria-label={t('Karar')}>
            <ToggleButton value={true} sx={wide}>
              {t('Kabul et')}
            </ToggleButton>
            <ToggleButton value={false} sx={wide}>
              {t('Reddet')}
            </ToggleButton>
          </ToggleButtonGroup>
          {accept === false && <Typography variant="body2">{t('Puan ve yanıtlar değişmez.')}</Typography>}
          {accept && (
            <Box role="group" aria-label={t('Düzeltilecek yanıtlar')}>
              <Typography variant="body2" color="text.secondary">
                {t('En az bir yanıtı düzeltin; puan yeniden hesaplanır. Eski yanıtlar itiraz kaydında kalır.')}
              </Typography>
              <Stack divider={<Divider />}>
                {rows.map((a) => (
                  <AnswerEditor key={a.id} a={a} note={appealed.get(a.id) ?? null} value={drafts[a.id] ?? draftOf(a)} onChange={(v) => setDrafts((p) => ({ ...p, [a.id]: v }))} />
                ))}
              </Stack>
              {main.length > 0 && main.length < d.answers.length && (
                <FormControlLabel sx={wide} control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />} label={t('Bütün maddeleri göster')} />
              )}
            </Box>
          )}
          <TextField label={t('Karar gerekçesi')} value={note} onChange={(e) => setNote(e.target.value)} required fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: NOTE_MAX } }} />
          <ErrorAlert error={decide.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={decide.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button
          variant="contained"
          disabled={!ready || decide.isPending}
          onClick={() => decide.mutate({ accept, note: note.trim(), ...(accept && { answers }) }, { onSuccess: onDecided, onError })}
        >
          {accept === false ? t('İtirazı reddet') : t('Düzelt ve kabul et')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AppealEntry({ d, a }: { d: InspectionDetail; a: InspectionAppeal }) {
  const badge = APPEAL_BADGE[a.status];
  const answerOf = (id: string) => d.answers.find((x) => x.id === id);
  return (
    <Stack spacing={0.75} component="article" aria-label={t('{kisi} itirazı', { kisi: a.createdByName ?? '–' })} sx={{ overflowWrap: 'anywhere' }}>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <StatusBadge status={badge.status} label={t(badge.label)} />
        <Typography variant="body2" color="text.secondary">
          {[a.createdByName, fmtDateTime(a.createdAt)].filter(Boolean).join(' · ')}
        </Typography>
      </Stack>
      <Typography variant="body2">{a.reason}</Typography>
      {a.items.map((i) => (
        <Typography key={i.answerId} variant="body2" color="text.secondary">
          {[i.text ?? t('Madde'), i.note].filter(Boolean).join(': ')}
        </Typography>
      ))}
      {a.decidedAt && (
        <Box>
          <Typography variant="body2">
            <b>{t('Karar')}:</b> {a.decisionNote}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {[a.decidedByName, fmtDateTime(a.decidedAt)].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
      )}
      {a.status === 'ACCEPTED' && (
        <Typography variant="body2" fontWeight={600}>
          {t('Puan: {eski} → {yeni}', { eski: `${pctText(a.scoreBefore)} (${passText(a.passedBefore)})`, yeni: `${pctText(a.scoreAfter)} (${passText(a.passedAfter)})` })}
        </Typography>
      )}
      {a.changes.map((c) => (
        <Typography key={c.answerId} variant="body2">
          {c.text}: {appealValueText(c.before, answerOf(c.answerId))} → {appealValueText(c.after, answerOf(c.answerId))}
        </Typography>
      ))}
    </Stack>
  );
}

export function InspectionAppeals({ d }: { d: InspectionDetail }) {
  const [dialog, setDialog] = useState<'appeal' | 'withdraw' | null>(null);
  // Karar kaydedilince itiraz bekleyen olmaktan çıkar; pencere sonucu yazana kadar açık kalsın.
  const [deciding, setDeciding] = useState<InspectionAppeal | null>(null);
  const qc = useQueryClient();
  const [message, setMessage] = useState<{ severity: 'success' | 'warning'; text: string } | null>(null);
  const appeals = d.appeals ?? [];
  const pending = appeals.find((a) => a.status === 'PENDING');
  const withdraw = useAccountMutation((api, id: string) => api.post(`/inspections/${d.id}/appeals/${id}/withdraw`), INSPECTION_INVALIDATE);
  if (!appeals.length && !d.canAppeal && !message) return null;
  const close = () => {
    setDialog(null);
    setDeciding(null);
  };
  const failed = (e: unknown) => {
    if (!changedMeanwhile(e)) return;
    close();
    setMessage({ severity: 'warning', text: e.message });
    void qc.invalidateQueries({ queryKey: ['inspection'] });
    void qc.invalidateQueries({ queryKey: ['inspections'] });
  };
  return (
    <SectionCard
      title={t('Denetim itirazı')}
      subtitle={pending ? t('Karar verilene kadar denetim yeniden açılmaz ve arşivlenmez.') : undefined}
      action={
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {d.canAppeal && (
            <Button variant="outlined" onClick={() => setDialog('appeal')} sx={wide}>
              {t('İtiraz et')}
            </Button>
          )}
          {pending && d.canDecideAppeal && (
            <Button variant="contained" onClick={() => setDeciding(pending)} sx={wide}>
              {t('Karar ver')}
            </Button>
          )}
          {pending?.mine && (
            <Button variant="outlined" onClick={() => setDialog('withdraw')} sx={wide}>
              {t('İtirazı geri al')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack spacing={2} divider={<Divider />}>
        {message && (
          <Alert severity={message.severity} onClose={() => setMessage(null)}>
            {message.text}
          </Alert>
        )}
        {!appeals.length && d.canAppeal && (
          <Typography variant="body2" color="text.secondary">
            {t('Sonucun yanlış olduğunu düşünüyorsanız gerekçesini yazıp itiraz edin.')}
          </Typography>
        )}
        {appeals.map((a) => (
          <AppealEntry key={a.id} d={d} a={a} />
        ))}
      </Stack>
      {dialog === 'appeal' && (
        <AppealDialog
          d={d}
          onClose={close}
          onError={failed}
          onSent={(deciders) => {
            close();
            setMessage(
              deciders
                ? { severity: 'success', text: t('İtiraz gönderildi. Karar verebilecek {n} kişiye bildirildi.', { n: deciders }) }
                : { severity: 'warning', text: t('İtiraz kaydedildi ama karar verebilecek bağımsız bir yönetici yok. Hesap sahibinden denetimi yapmayan birine denetim yönetimi yetkisi vermesini isteyin.') },
            );
          }}
        />
      )}
      {deciding && (
        <DecideDialog
          d={d}
          appeal={deciding}
          onClose={close}
          onError={failed}
          onDecided={(r) => {
            close();
            const result = r.status === 'ACCEPTED' ? t('İtiraz kabul edildi. Yeni puan {puan}, {sonuc}.', { puan: pctText(r.scoreAfter), sonuc: passText(r.passedAfter) }) : t('İtiraz reddedildi.');
            const tasks = r.openTaskIds.length ? ` ${t('Artık uygun sayılan maddeler için {n} düzeltici görev açık kaldı. Gerekmiyorsa Görevler sayfasından silin.', { n: r.openTaskIds.length })}` : '';
            setMessage({ severity: tasks ? 'warning' : 'success', text: result + tasks });
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === 'withdraw' && !!pending}
        title={t('İtiraz geri alınsın mı?')}
        text={t('Karar verilmeden kapanır. Sonuca sonra yeniden itiraz edebilirsiniz.')}
        confirmLabel={t('İtirazı geri al')}
        busy={withdraw.isPending}
        error={withdraw.error}
        onConfirm={() => pending && withdraw.mutate(pending.id, { onSuccess: close, onError: failed })}
        onClose={() => {
          withdraw.reset();
          close();
        }}
      />
    </SectionCard>
  );
}
