/**
 * POS-5 sebep penceresi (ReasonDialog kalıbı): ödeme silme, yöntem düzeltme,
 * ödenmez, yeniden açma ve iade. Sebep listeden seçilir (işletmenin listesi
 * ya da varsayılanlar), "Diğer" açıklama ister; onay düğmesi işlemin parasal
 * etkisini gösterir. Hata fırlatan gönderimde pencere açık kalır.
 */
import { useLanguage } from '../terminalLanguage';
import { reasonLabel } from '../reasonLabel';
import { touchKeyboardDevice } from '../keyboardPolicy';
import { Alert, Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { NoteKeyboard } from '../NoteKeyboard';
import { type ReactNode, useId, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney, fmtRecordedMoney } from '../../../lib/format';
import { Kbd, useFocusRing } from '../ui';
import { payErrorText } from './paymentModel';

export interface ReasonValue {
  reason: string;
  note: string | null;
}

/** Varsayılan sebepler (sunucu listesi gelmezse). */
export const DEFAULT_REASONS = {
  PAYMENT_VOID: ['Yanlış yöntem', 'Yanlış tutar', 'Müşteri vazgeçti', 'Diğer'],
  PAYMENT_EDIT: ['Yanlış yöntem seçildi', 'Müşteri yöntemi değiştirdi', 'Diğer'],
  UNPAID: ['İkram (müşteri memnuniyeti)', 'Personel yemeği', 'Sahip / ortak', 'Diğer'],
  REOPEN: ['Ödeme yanlış alındı', 'Ürün eklenecek', 'Müşteri itirazı', 'Diğer'],
  REFUND: ['Müşteri iade etti', 'Ürün kusurlu', 'Yanlış ürün', 'Diğer'],
} as const;

/** Sunucunun sebep listesi (`ops.reasons[kind]`), yoksa varsayılan. */
export function reasonsFor(ops: { reasons?: Record<string, { name: string }[] | undefined> } | null | undefined, kind: keyof typeof DEFAULT_REASONS): string[] {
  const list = ops?.reasons?.[kind];
  return list?.length ? list.map((r) => r.name) : [...DEFAULT_REASONS[kind]];
}

const needsNote = (r: string | null) => !!r && r.toLocaleLowerCase('tr-TR').startsWith('diğer');

export function ReasonPrompt({
  title,
  subtitle,
  reasons,
  effect,
  confirmLabel,
  danger,
  hint,
  blocked,
  children,
  afterReason,
  canSubmit = true,
  onSubmit,
  onClose,
}: {
  title: string;
  subtitle?: string;
  reasons: string[];
  effect?: { label: string; amount: number; currency?: string | null } | null;
  confirmLabel: string;
  danger?: boolean;
  /** "Yönetici onayı gerekir" ipucu. */
  hint?: string | null;
  blocked?: string | null;
  /** Ek alanlar (yöntem seçimi, adetler). */
  children?: ReactNode;
  afterReason?: ReactNode;
  canSubmit?: boolean;
  onSubmit(v: ReasonValue): Promise<void>;
  onClose(): void;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const { t } = useLanguage();
  const noteRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missingReason = !reason;
  const missingNote = needsNote(reason) && !note.trim();

  const submit = async () => {
    setTried(true);
    if (submitting.current || busy || blocked || missingReason || missingNote || !canSubmit) {
      if (missingNote && !missingReason && !touchKeyboardDevice()) noteRef.current?.focus();
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ reason: reason!, note: note.trim() || null });
    } catch (err) {
      setError(payErrorText(err, t));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      sx={afterReason ? { '& .MuiDialog-container': { alignItems: 'flex-start' } } : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing && e.target === e.currentTarget) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: subtitle ? 0 : undefined }}>
        {title}
      </DialogTitle>
      <DialogContent>
        {subtitle && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {subtitle}
          </Typography>
        )}
        {children && <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          {children}
        </Box>}
        <Typography component="h3" sx={{ fontWeight: 700, mt: 1, mb: 1 }} id={`${titleId}-r`}>
          {t('Sebep', 'Reason')}
        </Typography>
        <Box role="radiogroup" aria-labelledby={`${titleId}-r`} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
          {reasons.map((r) => {
            const on = reason === r;
            return (
              <ButtonBase
                key={r}
                disabled={busy}
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setReason(r);
                  if (needsNote(r) && !touchKeyboardDevice()) setTimeout(() => noteRef.current?.focus(), 0);
                }}
                sx={{
                  minHeight: 52,
                  px: 1.5,
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  borderRadius: '10px',
                  border: `1px solid ${on ? ds.accent : ds.line2}`,
                  bgcolor: on ? ds.accentSoft : ds.surface,
                  color: on ? ds.accent : ds.ink,
                  fontWeight: 600,
                  ...ring,
                }}
              >
                {reasonLabel(r, t)}
              </ButtonBase>
            );
          })}
        </Box>
        {tried && missingReason && (
          <Typography variant="body2" sx={{ color: ds.crit, mt: 0.5 }} role="alert">
            {t('Sebep seçin.', 'Select a reason.')}
          </Typography>
        )}
        <NoteKeyboard disabled={busy} value={note} onChange={setNote} label={t('Açıklama', 'Note')} maxLength={300} multiline>
          <TextField
            disabled={busy}
            inputRef={noteRef}
            label={needsNote(reason) ? t('Açıklama (zorunlu)', 'Note (required)') : t('Açıklama (isteğe bağlı)', 'Note (optional)')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            multiline
            minRows={1}
            sx={{ mt: 2 }}
            error={tried && missingNote}
            helperText={tried && missingNote ? t('Bu sebepte açıklama zorunlu.', 'This reason requires a note.') : undefined}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
        </NoteKeyboard>
        {afterReason && <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          {afterReason}
        </Box>}
        {effect && (
          <Stack direction="row" justifyContent="space-between" sx={{ mt: 2, p: 1.5, borderRadius: '10px', bgcolor: ds.surface2 }}>
            <Typography color="text.secondary">{effect.label}</Typography>
            <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{effect.currency === null ? fmtRecordedMoney(effect.amount) : fmtMoney(effect.amount, effect.currency)}</Typography>
          </Stack>
        )}
        {hint && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {hint}
          </Alert>
        )}
        {blocked && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {blocked}
          </Alert>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
          <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
            {t('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
          </Button>
          <Button variant="contained" color={danger ? 'error' : 'primary'} onClick={() => void submit()} disabled={busy || !!blocked || !canSubmit} sx={{ flex: 2, minHeight: 52, fontWeight: 700 }}>
            {busy ? t('Gönderiliyor…', 'Sending…') : confirmLabel}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
