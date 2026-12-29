import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useId, useMemo, useState } from 'react';

import { productFoodData } from './productFood';
import type { SaleItem } from '../../lib/pos';
import { ALL, filterItems, matchesBarcode } from './CatalogPane';
import { useOskField } from './OnScreenKeyboard';
import { useLanguage } from './terminalLanguage';

const page = 30;

export function ProductInfo({ items, initialQuery, categoryNames, hidden, offline, onClose }: {
  items: SaleItem[]; hidden: ReadonlySet<string>; initialQuery: string; categoryNames: ReadonlyMap<string, string>; offline: boolean; onClose(): void;
}) {
  const { t } = useLanguage();
  const title = useId();
  const [query, setQuery] = useState(initialQuery);
  const [limit, setLimit] = useState(page);
  const change = (value: string) => { setQuery(value); setLimit(page); };
  const label = t('Ürün ara', 'Search products');
  const osk = useOskField({ value: query, onChange: change, label });
  const found = useMemo(() => {
    const code = query.trim();
    const exact = code ? items.filter(item => matchesBarcode(item, code)) : [];
    return exact.length ? exact : filterItems(items, ALL, query, { hidden });
  }, [items, query, hidden]);
  const unavailable = t('Bu kasada bilgi yok. Menüyü yenileyin.', 'Information unavailable on this register. Refresh the menu.');
  const missing = t('Bilgi girilmemiş', 'Not recorded');
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby={title} slotProps={{ paper: { sx: { m: 1, width: 'calc(100% - 16px)' } } }}>
      <DialogTitle id={title}>{t('Alerjen ve kalori', 'Allergens and calories')}</DialogTitle>
      <Box sx={{ px: 3, pb: 1.5 }}>
        <TextField value={query} size="small" fullWidth label={label} autoComplete="off"
          onChange={e => change(e.target.value)} slotProps={{ htmlInput: osk }} />
        {offline && <Typography role="status" sx={{ mt: 1, fontWeight: 700 }}>{t('Çevrimdışı menü güncel olmayabilir.', 'The offline menu may be outdated.')}</Typography>}
        <Typography variant="body2" sx={{ mt: 1 }}>{t('Ekler ve porsiyonlar bilgileri değiştirebilir. Alerjileri mutfakla doğrulayın.', 'Extras and portions may change these values. Confirm allergies with the kitchen.')}</Typography>
      </Box>
      <DialogContent dividers key={query} sx={{ py: 0 }}>
        {!found.length && <Typography sx={{ py: 2 }}>{t('Ürün bulunamadı.', 'No products found.')}</Typography>}
        {found.slice(0, limit).map(item => {
          const { allergens, calories } = productFoodData(item, t);
          return (
            <Box key={item.id} component="article" sx={{ py: 1.5, overflowWrap: 'anywhere', '& + article': { borderTop: 1, borderColor: 'divider' } }}>
              <Typography component="h3" fontWeight={700}>{item.name}</Typography>
              <Typography variant="body2" color="text.secondary">{[item.categoryId && categoryNames.get(item.categoryId), item.code || item.barcode].filter(Boolean).join(' · ')}</Typography>
              <Typography variant="body2">{t('Alerjenler', 'Allergens')}{!allergens.length && <> · <strong>{item.allergens === undefined ? unavailable : missing}</strong></>}</Typography>
              {!!allergens.length && <Box component="ul" sx={{ m: 0, p: 0, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {allergens.map((name, index) => <Typography key={index} component="li" variant="body2" sx={{ listStyle: 'none', px: 1, py: 0.25, bgcolor: 'action.hover', borderRadius: 1, fontWeight: 600 }}>{name}</Typography>)}
              </Box>}
              <Typography variant="body2">{t('Kalori', 'Calories')} · <strong>{calories || (item.calories === undefined ? unavailable : missing)}</strong></Typography>
            </Box>
          );
        })}
        {limit < found.length && <Button fullWidth sx={{ minHeight: 44 }} onClick={() => setLimit(n => n + page)}>{t('Daha fazla göster', 'Show more')}</Button>}
      </DialogContent>
      <DialogActions><Button sx={{ minHeight: 44 }} onClick={onClose}>{t('Kapat', 'Close')}</Button></DialogActions>
    </Dialog>
  );
}
