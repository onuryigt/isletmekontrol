import { useItemCurrency } from './itemCurrency';
/**
 * POS-1b: kg ürününe miktar girişi ve toplu kalem çarpanı. Dokunmatik tuş
 * takımı ve klavye birlikte çalışır; Enter onaylar, Esc kapatır.
 */
import { touchKeyboardDevice } from './keyboardPolicy';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import { Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { parseMoneyInput } from './ticketModel';
import { useLanguage } from './terminalLanguage';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { ambiguousMultiplier, MAX_QUANTITY, parseKg, parseMultiplier, previewLineTotal, weightChoices } from '../../lib/posCatalog';
import { displayNumberSx, Kbd, useFocusRing } from './ui';

export const MAX_ENTRY = 2500;
export function entryQuantity(text: string) {
  const value = parseMultiplier(text);
  return value !== null && value <= MAX_ENTRY ? value : null;
}

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'] as const;

/** Dokunmatik tuş takımı (her tuş ≥ 56 px). */
export function Numpad({ onKey, label, compact }: { onKey(k: string): void; label: string; /** Bu medya sorgusunda tuşlar 44 px'e iner (kısa ekran). */ compact?: string }) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  return (
    <Box role="group" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
      {KEYS.map((k) => (
        <Button
          key={k}
          type="button"
          variant="outlined"
          color="inherit"
          onClick={() => onKey(k)}
          aria-label={k === '⌫' ? t('Son haneyi sil', 'Delete last digit') : k === ',' ? t('Virgül', 'Decimal separator') : k}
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

// Ölçüm beş hane, adisyonun birimi gram. Tutar yolunda en yakın gramı bul.
export function scaleQuantity(text: string, price: number, amount: boolean) {
  if (amount) {
    const cents = parseMoneyInput(text);
    if (!cents || !Number.isSafeInteger(cents) || price <= 0 || cents > MAX_QUANTITY * price) return null;
    const grams = Math.round(cents * 1000 / price);
    return grams ? grams / 1000 : null;
  }
  const kg = parseKg(text);
  if (kg !== null) return kg;
  const match = /^(\d+)[,.](\d{4,5})\s*(?:kg)?$/i.exec(text.trim());
  if (!match) return null;
  const units = Number(match[1]) * 100000 + Number(match[2].padEnd(5, '0'));
  if (units > MAX_QUANTITY * 100000 || units < 50) return null;
  return Math.round(units / 100) / 1000;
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
  onSubmit(kg: number, measuredKg?: number): void;
}) {
  const currency = useItemCurrency();
  const symbol = currency && currency !== 'TRY' ? currency : '₺';
  const ds = useDs();
  const { t } = useLanguage();
  const [amount, setAmount] = useState(false);
  const [text, setText] = useState(initial ? String(initial).replace('.', ',') : '');
  const [tried, setTried] = useState(false);
  const [warning, warn] = useState('');
  const [reading, read] = useState(false);
  const kg = warning || reading ? null : scaleQuantity(text, item.price, amount);
  const alternatives = amount || warning || reading ? [] : weightChoices(text, mode === 'add' ? MAX_ENTRY : MAX_QUANTITY);
  const rounded = kg !== null && !amount && parseKg(text) === null;
  const [confirmed, setConfirmed] = useState('');
  const [locked, setLocked] = useState(false);
  const guard = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(guard.current), []);
  const overLimit = kg !== null && mode === 'add' && kg > MAX_ENTRY;
  const accept = kg !== null && (!rounded || confirmed === text) && !overLimit;
  const change = (value: string) => { setConfirmed(''); setText(value); };
  function changeUnit(toAmount: boolean) {
    if (toAmount === amount) return;
    change(kg === null ? '' : String(toAmount ? previewLineTotal(item.price, kg) / 100 : kg).replace('.', ','));
    setAmount(toAmount);
    setTried(false);
  }
  const invalid = overLimit || (text.trim() !== '' && kg === null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!accept || busy || guard.current !== undefined) return;
    if (mode === 'add') {
      setLocked(true);
      guard.current = setTimeout(() => { guard.current = undefined; setLocked(false); }, 3000);
    }
    if (rounded) onSubmit(kg, Number.parseFloat(text.replace(',', '.')));
    else onSubmit(kg);
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="pos-kg-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-kg-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
          {item.name}: {t('miktar', 'Weight')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t('Kilogram fiyatı', 'Price per kg')} {fmtMoney(item.price, currency)}
          </Typography>
          <Stack direction="row" sx={{ mb: 1, '& button': { minHeight: 48 } }}>
            <Button aria-pressed={!amount} disabled={reading || busy} onClick={() => changeUnit(false)}>{t('Ağırlık', 'Weight')}</Button>
            <Button aria-pressed={amount} disabled={reading || busy || (rounded && !accept) || !item.price} onClick={() => changeUnit(true)}>{t('Tutardan hesapla', 'From amount')}</Button>
          </Stack>
          <TextField data-pos-decimal=""
            label={amount ? t('Hedef tutar (₺)', 'Target amount (₺)').replace('₺', symbol) : t('Miktar (kg)', 'Weight (kg)')}
            disabled={reading || !!warning || busy}
            value={text}
            onChange={(e) => change(e.target.value)}
            autoFocus={!touchKeyboardDevice()}
            fullWidth
            autoComplete="off"
            placeholder={amount ? '42,00' : '0,350'}
            error={invalid || (tried && kg === null)}
            helperText={overLimit ? t(`Tek seferde en fazla ${MAX_ENTRY} ürün girilebilir.`, 'Maximum per entry: {n}').replace('{n}', String(MAX_ENTRY)) : amount ? t('En yakın gramın satış tutarı gösterilir.', 'Total is rounded to the nearest gram.') :
              rounded ? t('Satış miktarı en çok 3 ondalık. Gramı onaylayın.', 'Confirm the weight in grams.') :
              t('En çok 5 ondalık veya tam gram (350 g).', 'Up to 5 decimals or whole grams (350 g).')}
            slotProps={{ htmlInput: { inputMode: touchKeyboardDevice() ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } }, input: { endAdornment: <Box sx={{ ml: 1, color: ds.ink3 }}>{amount ? symbol : 'kg'}</Box> } }}
          />
          {alternatives.length > 0 && <Stack direction="row" spacing={1}>
            {alternatives.map(value => <Button type="button" key={value} variant="outlined" disabled={busy}
              sx={{ flex: 1, minHeight: 48 }} onClick={() => change(value)}>{value} kg</Button>)}
          </Stack>}
          <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ my: 1.5 }}>
            <Typography color="text.secondary">{t('Tutar', 'Amount')}{kg !== null && (rounded || amount) && ' · ' + kg.toFixed(3).replace('.', ',') + ' kg'}</Typography>
            <Typography aria-label={t('Tutar', 'Amount')} aria-live="polite" sx={{ ...displayNumberSx, fontSize: 30 }}>
              {kg !== null ? fmtMoney(previewLineTotal(item.price, kg), currency) : '—'}
            </Typography>
          </Stack>
          {rounded && !overLimit && <Button aria-pressed={confirmed === text} onClick={() => setConfirmed(text)}>{Math.round(kg * 1000)} g · {t('Onayla', 'Confirm')}</Button>}
          {readScale && <Button disabled={busy||reading} onClick={async()=>{
            read(true);
            try {
              const r = await readScale();
              setAmount(false);
              change(String(r.weightKg??'').replace('.',','));
              warn(r.canAdd?'':r.warning||t('Tartı dengede değil.', 'Scale unstable.'));
            } catch { warn(t('Tartı okunamadı.', 'Scale unavailable.')); }
            finally { read(false); }
          }}>{t('Tartıdan oku', 'Read scale')}</Button>}
          {warning && <Typography role="alert" color="error">{warning} <Button onClick={()=>{warn('');setText('');}}>{t('Elle gir', 'Manual entry')}</Button></Typography>}
          <Numpad label={t('Miktar tuş takımı', 'Quantity keypad')} onKey={k => { if (!reading && !warning && !busy) change(applyKey(text, k, 14)); }} />
          {error && (
            <Typography role="alert" sx={{ mt: 1.5, color: ds.crit }}>
              {error}
            </Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} disabled={busy} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
              {t('Vazgeç', 'Cancel')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
            </Button>
            <Button type="submit" variant="contained" disabled={busy || locked || !accept} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} aria-keyshortcuts="Enter">
              {mode === 'add' ? t('Adisyona ekle', 'Add to ticket') : t('Miktarı güncelle', 'Update weight')}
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
  const { t } = useLanguage();
  const [text, setText] = useState(initial ?? '');
  const m = entryQuantity(text);
  const choices = ambiguousMultiplier(text)
    ? [text.trim().replace('.', ''), text.trim().replace('.', ',')].filter(v => entryQuantity(v) !== null)
    : [];
  const invalid = text.trim() !== '' && m === null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (m !== null) onSubmit(m);
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="pos-mult-title">
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id="pos-mult-title" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
          {t('Toplu adet', 'Bulk quantity')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t('Sonra dokunduğunuz ya da okuttuğunuz ürün bu adetle eklenir. Kg ürününde ondalık miktar (ör. 0,250) yazılabilir.', 'Applies to the next item. For kg enter a decimal (0,250).')}
          </Typography>
          <TextField data-pos-decimal=""
            label={t('Adet', 'Quantity')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus={!touchKeyboardDevice()}
            fullWidth
            autoComplete="off"
            error={invalid}
            helperText={invalid && !choices.length ? t(`Tek seferde en fazla ${MAX_ENTRY} ürün girilebilir. Kalem üst sınırı ${MAX_QUANTITY}.`, 'Maximum per entry: {n}').replace('{n}', String(MAX_ENTRY)) : ' '}
            slotProps={{ htmlInput: { inputMode: touchKeyboardDevice() ? 'none' : 'decimal', style: { fontSize: 24, fontWeight: 600, height: 40 } } }}
          />
          {choices.length > 0 && <Stack direction="row" spacing={1}>
            {choices.map(value => <Button key={value} type="button" variant="outlined"
              sx={{ flex: 1, minHeight: 48 }} onClick={() => setText(value)}>{value}</Button>)}
          </Stack>}
          <Box sx={{ mt: 1 }}>
            <Numpad label={t('Adet tuş takımı', 'Quantity keypad')} onKey={(k) => setText((t) => applyKey(t, k, 8))} />
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button onClick={onClose} sx={{ flex: 1, minHeight: 52 }} aria-keyshortcuts="Escape">
              {t('Vazgeç', 'Cancel')}
            </Button>
            <Button type="submit" variant="contained" disabled={m === null} sx={{ flex: 2, minHeight: 52, fontSize: 16, fontWeight: 700 }} aria-keyshortcuts="Enter">
              × {t('Çarpanı ayarla', 'Set multiplier')}
            </Button>
          </Stack>
        </DialogContent>
      </Box>
    </Dialog>
  );
}
