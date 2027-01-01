import { useRef, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { NOTE_MAX } from '../../lib/posOptions';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import { taxLabel, type TicketCommand } from '../../lib/pos';
import { TAX_CHOICES } from '../../lib/posPanel';
import { RegisterTextField } from './RegisterTextField';
import { useLanguage } from './terminalLanguage';
import { parseMoneyInput } from './ticketModel';

export function CustomItemDialog({ country = TAX_CHOICES, rates, initialName, initialQuantity, onClose, onSubmit }: {
  /** Ülkenin oranları; gelmezse Türkiye'ninkiler. */
  country?: readonly number[];
  rates: number[];
  initialName: string;
  initialQuantity: number;
  onClose(): void;
  onSubmit(cmd: Extract<TicketCommand, { type: 'ADD_ITEM' }>): Promise<void>;
}) {
  const currency = useItemCurrency();
  const { t } = useLanguage();
  const [name, setName] = useState(initialName);
  const [price, setPrice] = useState('');
  const [count, setCount] = useState(String(initialQuantity));
  const [vat, setVat] = useState<number>();
  const [note, setNote] = useState('');
  const [rejection, setRejection] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const clean = name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/(?![\u200c\u200d])\p{Cf}/gu, '')
    .replace(/(^|\s)[\u200c\u200d]+|[\u200c\u200d]+(?=\s|$)/g, '$1').replace(/ {2,}/g, ' ').trim();
  const long = [...clean].length > 60;
  const amount = parseMoneyInput(price);
  const quantity = /^\d+$/.test(count) ? Number(count) : 0;
  const total = (amount ?? 0) * quantity;
  const over = total > 100_000_000;
  const options = [...new Set([...country, ...rates])].sort((a, b) => a - b);
  const valid = !!clean && !long && !!amount && amount > 0 && quantity > 0 && quantity <= 2500 &&
    !over && vat !== undefined && options.includes(vat) && note.length <= NOTE_MAX;
  async function submit() {
    if (sending.current || !valid || !amount || vat === undefined) return;
    sending.current = true;
    setRejection('');
    setBusy(true);
    try {
      await onSubmit({ type: 'ADD_ITEM', customItem: { name: clean, price: amount, taxRateBp: vat }, quantity, note: note.trim() || null });
    } catch (err) {
      setRejection(posPhrase(errorText(err), t));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const title = t('Menü dışı ürün', 'Off-menu item');
  const tax = t('KDV', 'VAT');
  return <Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : onClose} aria-label={title}>
    <DialogTitle>{title}</DialogTitle>
    <DialogContent dividers inert={busy}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <Typography variant="body2">{t('Yalnız bu adisyona eklenir. Stoktan düşmez.', 'This ticket only. No stock deduction.')}</Typography>
        <RegisterTextField label={t('Ürün adı', 'Item name')} value={name} onValue={setName} autoFocus
          error={long || (!!name && !clean)} helperText={long ? [...clean].length + ' / 60' : undefined} />
        <Stack direction="row" spacing={1}>
          <RegisterTextField label={t('KDV dahil fiyat', 'Price incl. VAT')} value={price} onValue={setPrice} mode="decimal"
            error={!!price && (!amount || amount < 0 || over)} fullWidth />
          <RegisterTextField label={t('Adet', 'Quantity')} value={count} onValue={setCount} mode="numeric"
            error={!quantity || quantity > 2500} sx={{ width: 125 }} helperText={!quantity || quantity > 2500 ? '1–2500' : undefined} />
        </Stack>
        {over && <Alert severity="error">{t('Satır sınırı', 'Line limit')} · {fmtMoney(100_000_000, currency)}</Alert>}
        <Stack spacing={1} role="group" aria-label={tax}>
          <Typography variant="subtitle2">{tax}</Typography>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {options.map(rate => <Button key={rate} aria-pressed={rate === vat} variant={rate === vat ? 'contained' : 'outlined'}
              sx={{ minHeight: 48, flex: 1 }} onClick={() => setVat(rate)}>{taxLabel(rate)}</Button>)}
          </Stack>
        </Stack>
        <RegisterTextField label={t('Not', 'Note')} value={note} onValue={setNote} error={note.length > NOTE_MAX}
          helperText={note.length > NOTE_MAX ? note.length + ' / ' + NOTE_MAX : undefined} />
      </Stack>
    </DialogContent>
    {rejection && <Alert severity="error">{rejection}</Alert>}
    <DialogActions>
      <Button disabled={busy} onClick={onClose} sx={{ minHeight: 48 }}>{t('Vazgeç', 'Cancel')}</Button>
      <Button variant="contained" disabled={busy || !valid} onClick={submit} sx={{ minHeight: 48 }}>
        {t('Ekle', 'Add')}{total > 0 && !over && ' · ' + fmtMoney(total, currency)}
      </Button>
    </DialogActions>
  </Dialog>;
}
