/**
 * POS-4 ortak sebep penceresi: ikram, iptal/zayi, adisyon iptali, servis
 * ücretini kaldırma. Sebep listeden seçilir (işletmenin listesi), ayar ya da
 * sebep ("Diğer") açıklamayı zorunlu kılabilir; kısmi adet seçilebilir;
 * onay düğmesi işlemin parasal etkisini gösterir. İptal ve zayi aynı pencerede
 * iki sekmedir (iptal: hazırlanmadı, stok geri döner; zayi: tüketildi).
 */
import { touchKeyboardDevice } from './keyboardPolicy';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { NoteKeyboard } from './NoteKeyboard';
import { Alert, Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import { reasonLabel } from './reasonLabel';
import { useLanguage } from './terminalLanguage';
import type { PosSettingsValues } from '../../lib/posFloor';
import { coveredByTicketNote, errorCode, noteRequired, opsErrorText, type OpsReason, reasonError, type ReasonKind } from '../../lib/posTicketOps';
import { Kbd, QtyStepper, useFocusRing } from './ui';

export interface ReasonMode {
  kind: ReasonKind;
  /** Sekme adı ("İptal", "Zayi"). */
  label: string;
  /** Sekmenin kısa açıklaması. */
  hint?: string;
}

export interface ReasonResult {
  kind: ReasonKind;
  reason: string | null;
  note: string | null;
  quantity: number;
}

export function ReasonDialog({
  title,
  subtitle,
  modes,
  initialKind,
  reasons,
  settings,
  ticketNote,
  reasonOptional,
  quantity,
  effect,
  confirmLabel,
  danger,
  approvalHint,
  blocked,
  onSubmit,
  onClose,
}: {
  title: string;
  subtitle?: string;
  modes: ReasonMode[];
  initialKind?: ReasonKind;
  reasons: Partial<Record<ReasonKind, OpsReason[]>>;
  settings?: Partial<PosSettingsValues>;
  /** d1c: adisyon notu (varsa ayarın açıklama zorunluluğunu karşılar). */
  ticketNote?: string | null;
  /** Sebep isteğe bağlı mı (gönderilmemiş kalemin iptali, taslak adisyonun iptali). */
  reasonOptional?(kind: ReasonKind): boolean;
  /** Kısmi adet: tam sayı adetli kalemde. */
  quantity?: { max: number; initial: number };
  /** Parasal etki: "İptal edilecek tutar". */
  effect(kind: ReasonKind, qty: number): { label: string; amount: number } | null;
  confirmLabel(kind: ReasonKind, qty: number): string;
  danger?(kind: ReasonKind): boolean;
  /** "Yönetici onayı gerekir" ipucu. */
  approvalHint?(kind: ReasonKind, qty: number): string | null;
  /** İşlem yapılamıyorsa sebebi (ör. bağlantı yok). */
  blocked?: string | null;
  /** Hata fırlatırsa pencere açık kalır ve hatayı gösterir. */
  onSubmit(r: ReasonResult): Promise<void>;
  onClose(): void;
}) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const noteRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ReasonKind>(initialKind ?? modes[0].kind);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(quantity?.initial ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  // Sunucu sebep listesini ya da açıklama zorunluluğunu bildirirse.
  const [override, setOverride] = useState<Partial<Record<ReasonKind, OpsReason[]>>>({});
  const [forceNote, setForceNote] = useState<Set<ReasonKind>>(() => new Set());

  const options = useMemo(() => override[kind] ?? reasons[kind] ?? [], [override, reasons, kind]);
  const optional = !!reasonOptional?.(kind);
  // Sebep verilmezse sunucu açıklamayı da sormaz (isteğe bağlı sebepte).
  const needsNote = (reason !== null || !optional) && (forceNote.has(kind) || noteRequired(kind, reason, options, settings, ticketNote));
  const viaTicketNote = !forceNote.has(kind) && !note.trim() && coveredByTicketNote(kind, reason, options, settings, ticketNote);
  const missingReason = !optional && !reason;
  const missingNote = needsNote && !note.trim();
  const q = quantity ? qty : 1;
  const fx = effect(kind, q);
  const hint = approvalHint?.(kind, q) ?? null;

  useEffect(() => {
    // Sekme değişince seçilen sebep o türde yoksa düşer.
    if (reason && !options.some((o) => o.name === reason)) setReason(null);
  }, [options, reason]);

  const submit = async () => {
    setTried(true);
    if (busy || blocked || missingReason || missingNote) {
      if (missingNote && !missingReason && !touchKeyboardDevice()) noteRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ kind, reason, note: note.trim() || null, quantity: q });
    } catch (err) {
      const re = reasonError(err);
      if (re) {
        if (re.options.length) setOverride((o) => ({ ...o, [re.kind]: re.options }));
        setReason(null);
      }
      if (errorCode(err) === 'NOTE_REQUIRED') {
        setForceNote((s) => new Set(s).add(kind));
        if (!touchKeyboardDevice()) setTimeout(() => noteRef.current?.focus(), 0);
      }
      setError(opsErrorText(err, tr));
    } finally {
      setBusy(false);
    }
  };

  const isDanger = danger?.(kind) ?? false;
  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="sm"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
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
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {subtitle}
          </Typography>
        )}
        <Stack spacing={2} sx={{ pt: subtitle ? 0 : 0.5 }}>
          {modes.length > 1 && (
            <Box>
              <ToggleButtonGroup
                exclusive
                fullWidth
                value={kind}
                onChange={(_, v: ReasonKind | null) => {
                  if (v) {
                    setKind(v);
                    setError(null);
                  }
                }}
                aria-label={tr('İşlem türü', 'Action type')}
              >
                {modes.map((m) => (
                  <ToggleButton key={m.kind} value={m.kind} sx={{ minHeight: 48, fontWeight: 700, fontSize: 15 }}>
                    {m.label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              {modes.find((m) => m.kind === kind)?.hint && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                  {modes.find((m) => m.kind === kind)!.hint}
                </Typography>
              )}
            </Box>
          )}

          {quantity && quantity.max > 1 && (
            <Stack direction="row" alignItems="center" spacing={1.5} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
              <Typography fontWeight={600}>{tr('Adet', 'Quantity')}</Typography>
              <QtyStepper label={tr('Adet', 'Quantity')} value={qty} min={1} max={quantity.max} onChange={value => { setQty(value); setError(null); }} size={48} />
              <Button variant={qty === quantity.max ? 'contained' : 'outlined'} color="inherit" onClick={() => { setQty(quantity.max); setError(null); }} sx={{ minHeight: 44, borderColor: ds.line2 }} aria-pressed={qty === quantity.max}>
                {tr('Tümü', 'All')} ({quantity.max})
              </Button>
            </Stack>
          )}

          <Box>
            <Typography fontWeight={600} id={`${titleId}-r`} sx={{ mb: 1 }}>
              {tr('Sebep', 'Reason')}{optional ? ` (${tr('isteğe bağlı', 'optional')})` : ''}
            </Typography>
            {options.length ? (
              <Box role="radiogroup" aria-labelledby={`${titleId}-r`} aria-required={!optional} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {options.map((o, i) => {
                  const on = reason === o.name;
                  return (
                    <ButtonBase
                      key={o.name}
                      role="radio"
                      aria-checked={on}
                      autoFocus={i === 0 && modes.length === 1 && !quantity}
                      onClick={() => {
                        setReason(on && optional ? null : o.name);
                        setError(null);
                      }}
                      sx={{ minHeight: 44, px: 2, borderRadius: '22px', fontWeight: 600, fontSize: 15, border: `2px solid ${on ? ds.accent : ds.line2}`, bgcolor: on ? ds.accentSoft : ds.surface, color: on ? ds.accent : ds.ink, ...ring }}
                    >
                      {reasonLabel(o.name, tr)}
                    </ButtonBase>
                  );
                })}
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {tr('Sebep listesi yüklenemedi.', 'The reason list could not be loaded.')}
              </Typography>
            )}
            {tried && missingReason && (
              <Typography role="alert" variant="body2" sx={{ color: ds.crit, mt: 0.75 }}>
                {tr('Bir sebep seçin.', 'Select a reason.')}
              </Typography>
            )}
          </Box>

          <NoteKeyboard value={note} onChange={setNote} label={tr('Açıklama', 'Note')} maxLength={200} multiline>
            <TextField
              inputRef={noteRef}
              label={needsNote ? tr('Açıklama (zorunlu)', 'Note (required)') : tr('Açıklama (isteğe bağlı)', 'Note (optional)')}
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 200))}
              multiline
              minRows={2}
              fullWidth
              required={needsNote}
              error={tried && missingNote}
              helperText={tried && missingNote ? tr('Bu işlemde açıklama zorunlu.', 'A note is required for this action.') : `${note.length}/200`}
            />
          </NoteKeyboard>
          {viaTicketNote && (
            <Typography role="note" aria-label={tr('Açıklama yerine adisyon notu', 'Ticket note used as the note')} variant="body2" sx={{ color: 'text.secondary', mt: -1 }}>
              {tr('Açıklama zorunlu; boş bırakırsanız adisyon notu açıklama olarak yazılır:', 'A note is required; if left empty, the ticket note is used:')} “{ticketNote!.trim()}”
            </Typography>
          )}

          {fx && (
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ px: 1.5, py: 1, borderRadius: '10px', bgcolor: ds.surface2 }}>
              <Typography color="text.secondary">{fx.label}</Typography>
              <Typography aria-label={fx.label} sx={{ fontWeight: 700, fontSize: 20, fontVariantNumeric: 'tabular-nums' }}>
                {fmtMoney(fx.amount, currency)}
              </Typography>
            </Stack>
          )}

          {hint && (
            <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />} sx={{ py: 0 }}>
              {hint}
            </Alert>
          )}
          {blocked && (
            <Alert severity="warning" role="status">
              {blocked}
            </Alert>
          )}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
          <Stack direction="row" spacing={1}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
              {tr('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
            </Button>
            <Button
              variant="contained"
              color={isDanger ? 'error' : 'primary'}
              onClick={() => void submit()}
              disabled={busy || !!blocked}
              aria-keyshortcuts="Enter"
              sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }}
            >
              {confirmLabel(kind, q)}
            </Button>
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
