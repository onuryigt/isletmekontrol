/**
 * POS-1b: kg ürününe miktar girişi ve toplu kalem çarpanı. Dokunmatik tuş
 * takımı ve klavye birlikte çalışır; Enter onaylar, Esc kapatır.
 */
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import { Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { MAX_QUANTITY, parseKg, parseMultiplier, previewLineTotal } from '../../lib/posCatalog';
import { displayNumberSx, Kbd, useFocusRing } from './ui';

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'] as const;

/** Dokunmatik tuş takımı (her tuş ≥ 56 px). */
export function Numpad({ onKey, label, compact }: { onKey(k: string): void; label: string; /** Bu medya sorgusunda tuşlar 44 px'e iner (kısa ekran). */ compact?: string }) {
  const ds = useDs();
  const ring = useFocusRing();
  return (
    <Box role="group" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
      {KEYS.map((k) => (
        <Button
          key={k}
          type="button"
          variant="outlined"
          color="inherit"
          onClick={() => onKey(k)}
          aria-label={k === '⌫' ? 'Son haneyi sil' : k === ',' ? 'Virgül' : k}
          sx={{ minHeight: 56, fontSize: 22, fontWeight: 700, borderColor: ds.line2, fontVariantNumeric: 'tabular-nums', ...(compact ? { [compact]: { minHeight: 44, fontSize: 20 } } : {}), ...ring }}
        >
          {k === '⌫' ? <BackspaceOutlinedIcon /> : k}
        </Button>
      ))}
    </Box>
  );
}

/** Tuş takımı girişini metne uygular. */
export function applyKey(text: string, k: string, max = 9): string {
  if (k === '⌫') return text.slice(0, -1);
  if (k === ',') return text.includes(',') || text.includes('.') ? text : `${text || '0'},`;
  return text.length >= max ? text : text + k;
}

/** Kg ürününe miktar: "0,350", canlı tutar, Enter ekler. */
export function KgDialog({
  item,
  readScale,
  mode,
  initial,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  item: { name: string; price: number };
  readScale?: () => Promise<{canAdd:boolean;weightKg:number|null;warning?:string}>;
  mode: 'add' | 'edit';
  initial?: number;
  busy?: boolean;
  error?: string | null;
  onClose(): void;
  onSubmit(kg: number): void;
}) {
  const ds = useDs();
  const [text, setText] = useState(initial ? String(initial).replace('.', ',') : '');
  const [tried, setTried] = useState(false);
  const [warning, warn] = useState('');
  const [reading, read] = useState(false);
  const kg = warning || reading ? null : parseKg(text);
  const invalid = text.trim() !== '' && kg === null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (kg === null || busy) return;
    onSubmit(kg);
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-kg-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-kg-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
          {item.name}: miktar
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Kilogram fiyatı {fmtMoney(item.price)}
          </Typography>
          <TextField
            label="Miktar (kg)"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
            fullWidth
            autoComplete="off"
            placeholder="0,350"
            error={invalid || (tried && kg === null)}
            helperText={invalid || (tried && kg === null) ? 'Miktarı kg olarak yazın (ör. 0,350 ya da 350 g); en çok 3 ondalık.' : 'Gram için "350 g" yazabilirsiniz.'}
            slotProps={{ htmlInput: { inputMode: 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } }, input: { endAdornment: <Box sx={{ ml: 1, color: ds.ink3 }}>kg</Box> } }}
          />
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ my: 1.5 }}>
            <Typography color="text.secondary">Tutar</Typography>
            <Typography aria-label="Tutar" aria-live="polite" sx={{ ...displayNumberSx, fontSize: 30 }}>
              {kg !== null ? fmtMoney(previewLineTotal(item.price, kg)) : '—'}
            </Typography>
          </Stack>
          {readScale && <Button disabled={busy||reading} onClick={async()=>{
            read(true);
            try {
              const r = await readScale();
              setText(String(r.weightKg??'').replace('.',','));
              warn(r.canAdd?'':r.warning||'Tartı dengede değil.');
            } catch { warn('Tartı okunamadı.'); }
            finally { read(false); }
          }}>Tartıdan oku</Button>}
          {warning && <Typography role="alert" color="error">{warning} <Button onClick={()=>{warn('');setText('');}}>Elle gir</Button></Typography>}
          <Numpad label="Miktar tuş takımı"  onKey={(k) => setText((t) => applyKey(t, k))} />
          {error && (
            <Typography role="alert" sx={{ mt: 1.5, color: ds.crit }}>
              {error}
            </Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
              Vazgeç <Kbd sx={{ ml: 1 }}>Esc</Kbd>
            </Button>
            <Button type="submit" variant="contained" disabled={busy || kg === null} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} aria-keyshortcuts="Enter">
              {mode === 'add' ? 'Adisyona ekle' : 'Miktarı güncelle'}
              <Kbd sx={{ ml: 1, bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 }}>Enter</Kbd>
            </Button>
          </Stack>
        </DialogContent>
      </Box>
    </Dialog>
  );
}

/** Toplu kalem: sayı yazılır, "×" ile sonraki ürün o adetle eklenir. */
export function MultiplierDialog({ initial, onClose, onSubmit }: { initial?: string; onClose(): void; onSubmit(m: number): void }) {
  const [text, setText] = useState(initial ?? '');
  const m = parseMultiplier(text);
  const invalid = text.trim() !== '' && m === null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (m !== null) onSubmit(m);
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="pos-mult-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-mult-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
          Toplu adet
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Sonra dokunduğunuz ya da okuttuğunuz ürün bu adetle eklenir. Kg ürününde ondalık miktar (ör. 0,250) yazılabilir.
          </Typography>
          <TextField
            label="Adet"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
            fullWidth
            autoComplete="off"
            error={invalid}
            helperText={invalid ? `1 ile ${MAX_QUANTITY} arasında bir sayı yazın.` : ' '}
            slotProps={{ htmlInput: { inputMode: 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } } }}
          />
          <Box sx={{ mt: 1 }}>
            <Numpad label="Adet tuş takımı" onKey={(k) => setText((t) => applyKey(t, k, 8))} />
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
              Vazgeç
            </Button>
            <Button type="submit" variant="contained" disabled={m === null} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} aria-keyshortcuts="Enter">
              × Çarpanı ayarla
            </Button>
          </Stack>
        </DialogContent>
      </Box>
    </Dialog>
  );
}
