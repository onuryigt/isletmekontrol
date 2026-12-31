/** Ürün formunda "yanında öner": misafir menüsünde ve kioskta sırayla gösterilen ürünler. */
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import { Autocomplete, Box, Chip, FormLabel, IconButton, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { fmtNumber, fmtPct } from '../../../lib/format';
import type { MenuItem } from '../../../lib/pos';
import { useAccountQuery } from '../../../lib/queries';
import { draggingSx, useSortable } from './Sortable';

interface BoughtTogether { days: number; tickets: number; items: { itemId: string; tickets: number; shareBp: number }[] }

/** Satışa göre öneri: ürünün adisyonlarında en çok birlikte satılanlar. Veri yoksa ya da okunamazsa hiçbir şey göstermez. */
function BoughtTogetherChips({ itemId, nameOf, skip, onAdd }: { itemId: string; nameOf(id: string): string | undefined; skip: string[]; onAdd(id: string): void }) {
  const { data } = useAccountQuery<BoughtTogether>('pos-bought-together', `/pos/menu/items/${itemId}/bought-together`, true, [itemId]);
  const rows = (data?.items ?? []).filter((r) => nameOf(r.itemId) && !skip.includes(r.itemId)).slice(0, 5);
  if (!data || !rows.length) return null;
  return (
    <Box role="group" aria-label={t('Birlikte en çok satılanlar')} sx={{ mt: 1.5 }}>
      <Typography variant="body2" fontWeight={600}>{t('Birlikte en çok satılanlar')}</Typography>
      <Typography variant="caption" component="p" color="text.secondary" sx={{ m: 0, mb: 1 }}>
        {t('Bu ürünün son {gun} gündeki {adet} adisyonuna göre.', { gun: data.days, adet: fmtNumber(data.tickets) })}
      </Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
        {rows.map((r) => {
          const text = `${nameOf(r.itemId)} · ${fmtPct(r.shareBp / 100, 0)}`;
          return <Chip key={r.itemId} variant="outlined" icon={<AddIcon />} label={text} aria-label={t('{ad}: önerilere ekle', { ad: text })} onClick={() => onAdd(r.itemId)} sx={{ minHeight: 44, maxWidth: '100%' }} />;
        })}
      </Stack>
    </Box>
  );
}

export function SuggestionField({ items, itemId, limit, value, onChange }: { items: MenuItem[]; itemId?: string; limit: number; value: string[]; onChange(v: string[]): void }) {
  const [picker, setPicker] = useState(0);
  const byId = new Map(items.map((i) => [i.id, i]));
  const nameOf = (id: string) => byId.get(id)?.name ?? t('Silinmiş ürün');
  const sort = useSortable<string>({ items: value, getId: (id) => id, getLabel: nameOf, onReorder: (ids) => onChange(ids) });
  const candidates = items.filter((i) => !i.archived && i.id !== itemId && !value.includes(i.id));
  return (
    <Box component="fieldset" sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
      <FormLabel component="legend">{t('Yanında öner')}</FormLabel>
      <Typography variant="caption" component="p" color="text.secondary" sx={{ m: 0, mb: 1 }}>
        {t('Bu ürün sepete eklenince QR menüde ve kioskta müşteriye, kasada kasiyere gösterilir. En çok {adet} ürün.', { adet: limit })}
      </Typography>
      {sort.live}
      {value.length > 0 && (
        <Stack component="ul" spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
          {sort.ordered.map((id) => (
            <Stack key={id} component="li" direction="row" alignItems="center" spacing={0.5} {...sort.rowProps(id)} sx={draggingSx}>
              {sort.handle(id)}
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {nameOf(id)}
                {byId.get(id)?.archived ? ` (${t('Arşivde')})` : ''}
              </Typography>
              <IconButton size="small" aria-label={t('{ad}: öneriden çıkar', { ad: nameOf(id) })} onClick={() => onChange(value.filter((x) => x !== id))} sx={{ minWidth: 44, minHeight: 44 }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
        </Stack>
      )}
      {value.length < limit && (
        <Autocomplete
          key={picker}
          size="small"
          options={candidates}
          getOptionLabel={(i) => i.name}
          getOptionKey={(i) => i.id}
          onChange={(_, i) => {
            if (!i) return;
            onChange([...value, i.id]);
            setPicker((n) => n + 1);
          }}
          noOptionsText={t('Eklenecek ürün kalmadı')}
          renderInput={(params) => <TextField {...params} label={t('Önerilecek ürün ekle')} />}
          sx={{ maxWidth: 420 }}
        />
      )}
      {itemId && value.length < limit && <BoughtTogetherChips itemId={itemId} nameOf={(id) => { const i = byId.get(id); return i && !i.archived ? i.name : undefined; }} skip={value} onAdd={(id) => onChange([...value, id])} />}
    </Box>
  );
}
