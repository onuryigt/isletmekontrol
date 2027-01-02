/** Ürün kartları › Fiyatları düzenle: listedeki kartların liste ve şube fiyatı tek pencerede değişir; yalnız değişen fiyat gönderilir. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { errorText } from '../../../components/common';
import { currentLocale, t } from '../../../i18n';
import { useAccountMutation } from '../../../lib/queries';
import { linkLost, notSentText } from '../../../lib/safePost';
import { type ProductRow, STOCK_INVALIDATE } from '../../../lib/stock';
import { kurusOf, MoneyField, tlInput } from './common';
import { readUnitPrice, unitPriceInput } from './TransferPrices';

type Field = 'listPrice' | 'branchPrice';
type Edits = Record<string, Partial<Record<Field, string>>>;
const PAGE = 50;

const savedText = (p: ProductRow, f: Field) => (f === 'listPrice' ? tlInput(p.listPrice) : p.branchPrice == null ? '' : unitPriceInput(p.branchPrice));
const read = (f: Field, text: string) => (text.trim() ? (f === 'listPrice' ? kurusOf(text) : readUnitPrice(text)) : null);
const invalid = (f: Field, text: string) => !!text.trim() && read(f, text) === null;

/** Kartın değişen fiyatları; aynı değerin başka yazımı değişiklik sayılmaz. */
function changesOf(p: ProductRow, edit: Edits[string] | undefined): Partial<Record<Field, number | null>> {
  const out: Partial<Record<Field, number | null>> = {};
  for (const f of ['listPrice', 'branchPrice'] as const) {
    const text = edit?.[f];
    if (text !== undefined && !invalid(f, text) && read(f, text) !== read(f, savedText(p, f))) out[f] = read(f, text);
  }
  return out;
}

export function ProductPricesDialog({ products, onClose, onDone }: { products: ProductRow[]; onClose(): void; onDone(text: string): void }) {
  const [edits, setEdits] = useState<Edits>({});
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [failed, setFailed] = useState<Record<string, string>>({});
  // Kaydedilenler liste yenilenmeden de kayıtlı sayılır: kalan hatalar düzeltilirken yeniden gönderilmez.
  const [stored, setStored] = useState<Record<string, Partial<ProductRow>>>({});
  const rows = products.map((p) => ({ ...p, ...stored[p.id] }));
  const branch = rows.some((p) => p.branchPrice !== undefined);
  const changed = rows.map((p) => ({ p, body: changesOf(p, edits[p.id]) })).filter((x) => Object.keys(x.body).length);
  const bad = rows.some((p) => (['listPrice', 'branchPrice'] as const).some((f) => invalid(f, edits[p.id]?.[f] ?? '')));
  const save = useAccountMutation(async (api, list: typeof changed) => {
    const ok: typeof changed = [];
    const errors: Record<string, string> = {};
    for (const [i, x] of list.entries()) {
      try {
        await api.patch(`/stock/products/${x.p.id}`, x.body);
        ok.push(x);
      } catch (e) {
        errors[x.p.id] = errorText(e);
        if (linkLost(e)) {
          for (const rest of list.slice(i + 1)) errors[rest.p.id] = notSentText();
          break;
        }
      }
    }
    return { ok, errors };
  }, STOCK_INVALIDATE);
  const run = () =>
    save.mutate(changed, {
      onSuccess: ({ ok, errors }) => {
        if (!Object.keys(errors).length) return onDone(t('{n} kartın fiyatı güncellendi.', { n: ok.length }));
        setFailed(errors);
        setStored((s) => ({ ...s, ...Object.fromEntries(ok.map((x) => [x.p.id, { ...s[x.p.id], ...x.body }])) }));
        setEdits((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !ok.some((x) => x.p.id === id))));
      },
    });
  const key = (text: string) => text.toLocaleLowerCase(currentLocale());
  const found = q.trim() ? rows.filter((p) => key(`${p.name} ${p.code}`).includes(key(q.trim()))) : rows;
  // Hatalı satır aramaya ve sayfaya takılmadan başta kalır.
  const shown = [...rows.filter((p) => failed[p.id]), ...found.filter((p) => !failed[p.id]).slice(0, limit)];
  const failures = Object.keys(failed).length;
  const field = (p: ProductRow, f: Field, label: string) => {
    const text = edits[p.id]?.[f] ?? savedText(p, f);
    return (
      <MoneyField
        label={label}
        value={text}
        disabled={save.isPending || (f === 'branchPrice' && p.branchPrice === undefined)}
        onChange={(v) => setEdits((all) => ({ ...all, [p.id]: { ...all[p.id], [f]: v } }))}
        error={invalid(f, text)}
        helperText={invalid(f, text) ? t('Geçerli bir tutar girin.') : undefined}
        fullWidth
        slotProps={{ htmlInput: { 'aria-label': `${p.name}: ${label}`, maxLength: 16 } }}
        sx={{ '& .MuiInputBase-root': { minHeight: 44 } }}
      />
    );
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Fiyatları düzenle')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Listede, ekrandaki süzgeçlere uyan ürünler var. Fiyatlar stok birimi başınadır; boş bırakılan fiyat silinir. Son alış fiyatı değişmez.')}
        </Typography>
        <TextField size="small" label={t('Ara')} value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} fullWidth sx={{ mb: 1.5 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
        {failures > 0 && (
          <Alert severity="error" sx={{ mb: 1.5 }}>
            {t('{n} kart kaydedilemedi. Nedeni kartın altında yazıyor; öbürleri kaydedildi.', { n: failures })}
          </Alert>
        )}
        <Stack component="ul" spacing={1.5} aria-label={t('Ürünler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {shown.map((p) => (
            <Box component="li" key={p.id} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr', sm: branch ? 'minmax(0, 1fr) 150px 150px' : 'minmax(0, 1fr) 150px' } }}>
              <Box sx={{ minWidth: 0, gridColumn: { xs: '1 / -1', sm: 'auto' }, overflowWrap: 'anywhere' }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{p.name}</Typography>
                <Typography variant="caption" color="text.secondary">{p.code} · {p.unit.abbreviation}</Typography>
              </Box>
              {field(p, 'listPrice', t('Liste fiyatı'))}
              {branch && field(p, 'branchPrice', t('Şube fiyatı'))}
              {failed[p.id] && <Typography variant="body2" color="error" sx={{ gridColumn: '1 / -1' }}>{failed[p.id]}</Typography>}
            </Box>
          ))}
        </Stack>
        {shown.length === 0 && <Typography color="text.secondary">{t('Aramaya uyan ürün yok.')}</Typography>}
        {found.length > limit && <Button onClick={() => setLimit(limit + PAGE)} sx={{ mt: 1, minHeight: 44 }}>{t('Daha fazla göster')}</Button>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!changed.length || bad || save.isPending} onClick={run}>
          {save.isPending ? t('Kaydediliyor…') : changed.length ? t('{n} kartı kaydet', { n: changed.length }) : t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
