/**
 * POS-4b: kişi başı servis ücreti için kişi sayısı (1–99). Tuş takımı, hızlı
 * düğmeler ve klavye (rakamlar, Backspace, Enter). Sunucu 400
 * POS_GUEST_COUNT_REQUIRED dediğinde ya da adisyonda `needsGuestCount`
 * varken açılır; komut `guestCount` ile yeniden gider.
 */
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { opsErrorText } from '../../lib/posTicketOps';
import { applyKey, Numpad } from './QuantityDialogs';
import { GuestDialog } from './TableDialogs';
import type { GuestMode } from './guestMix';
import type { GuestMix } from '../../lib/pos';
import { displayNumberSx, Kbd } from './ui';

const QUICK = [1, 2, 3, 4, 5, 6, 8, 10];

export function GuestCountDialog({ mode, guests, title, text, initial, submitLabel = 'Kaydet', onSubmit, onClose }: { mode?: GuestMode; guests?: GuestMix | null; title: string; text?: string; initial?: number | null; submitLabel?: string; onSubmit(n: number, mix?: GuestMix): Promise<void>; onClose(): void }) {
  const ds = useDs();
  const titleId = useId();
  const [value, setValue] = useState(initial ? String(initial) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(value);
  const valid = /^\d{1,2}$/.test(value) && n >= 1 && n <= 99;
  const submit = async (v = n) => {
    if (busy || !(v >= 1 && v <= 99)) return setError(value || v ? 'Kişi sayısı 1 ile 99 arasında olmalı.' : 'Kişi sayısını girin.');
    setBusy(true);
    setError(null);
    try {
      await onSubmit(v);
    } catch (err) {
      setError(opsErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (mode && mode !== 'OFF') return (
    <GuestDialog open title={title} mode={mode} askGuests guestsRequired askName={false}
      initial={{ guestCount: initial ?? null, guests, customerName: null }}
      busy={busy} error={error} submitLabel={submitLabel} onClose={onClose}
      onSubmit={async v => {
        if (busy || !v.guestCount) return;
        setBusy(true); setError(null);
        try { await onSubmit(v.guestCount, v.guests ?? undefined); }
        catch (err) { setError(opsErrorText(err)); }
        finally { setBusy(false); }
      }} />
  );
  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="xs"
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          setValue((t) => applyKey(t, e.key, 2));
          setError(null);
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          setValue((t) => t.slice(0, -1));
        } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {title}
      </DialogTitle>
      <DialogContent>
        {text && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {text}
          </Typography>
        )}
        <Box
          role="status"
          aria-live="polite"
          aria-label={`Kişi sayısı: ${value || 'girilmedi'}`}
          sx={{ ...displayNumberSx, fontSize: 40, textAlign: 'center', py: 1, mb: 1.5, borderRadius: '12px', bgcolor: ds.surface2, color: value ? ds.ink : ds.ink3 }}
        >
          {value || '—'}
        </Box>
        <Box role="group" aria-label="Hızlı kişi sayısı" sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1, mb: 1.5 }}>
          {QUICK.map((q) => (
            <Button key={q} variant={n === q ? 'contained' : 'outlined'} color="inherit" disabled={busy} onClick={() => { setValue(String(q)); setError(null); }} aria-label={`${q} kişi`} sx={{ minHeight: 48, fontWeight: 700, borderColor: ds.line2 }}>
              {q}
            </Button>
          ))}
        </Box>
        <Numpad label="Kişi sayısı tuş takımı" onKey={(k) => k !== ',' && setValue((t) => applyKey(t, k, 2))} compact="@media (max-height: 820px)" />
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: `1px solid ${ds.line}` }}>
        <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
          Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
        <Button variant="contained" disabled={busy || !valid} onClick={() => void submit()} aria-keyshortcuts="Enter" sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700, ml: '0 !important' }}>
          {busy ? <CircularProgress size={22} color="inherit" aria-label="Gönderiliyor" /> : submitLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
