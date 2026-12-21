/**
 * k-mobil: müşteri uygulamasında puanla alınan hediyenin teslim kodu satış ekranında.
 * Kasiyer 6 haneli kodu yazar; sunucu kodu doğrular, hediyeye bağlı ürünü adisyona ekler ve
 * ikram eder (0 TL), kodu kullanılmış sayar. Yetki ve onay kuralları kasiyerinkidir.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useId, useState } from 'react';

export function MobileGiftDialog({ number, onClose, onSubmit }: { number: number; onClose(): void; onSubmit(code: string): Promise<string | null> }) {
  const titleId = useId();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = code.replace(/\D/g, '').slice(0, 6);
  const send = async () => {
    if (clean.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      setError(await onSubmit(clean));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId}>Uygulama hediyesi</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Adisyon #{number}: müşterinin uygulamada gösterdiği 6 haneli kodu girin. Hediye ürünü ikram olarak eklenir, kod bir daha kullanılamaz.
        </Typography>
        <TextField
          autoFocus fullWidth label="Teslim kodu" value={clean}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
          slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, 'data-tour': 'k-mobil-kasa-kod' } }}
        />
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 48 }}>Vazgeç</Button>
        <Button variant="contained" disabled={clean.length !== 6 || busy} onClick={() => void send()} sx={{ minHeight: 48 }}>Hediyeyi ekle</Button>
      </DialogActions>
    </Dialog>
  );
}
