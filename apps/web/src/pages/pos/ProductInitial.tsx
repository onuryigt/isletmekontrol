import CloseIcon from '@mui/icons-material/Close';
import { Box, Button, Dialog, DialogTitle, IconButton } from '@mui/material';
import { useId, useMemo, useState } from 'react';
import type { SaleItem } from '../../lib/pos';
import { useLanguage } from './terminalLanguage';

function initial(name: string, locale: string) {
  const first = name.normalize('NFC').match(/[\p{L}\p{N}]/u)?.[0];
  return first && !/\p{N}/u.test(first) ? first.toLocaleUpperCase(locale) : '#';
}

export function useProductInitial(items: SaleItem[], enabled: boolean) {
  const { language } = useLanguage();
  const [letter, setLetter] = useState('');
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => {
    const map = new Map<string, SaleItem[]>();
    if (enabled && items.length >= 12) {
      for (const item of items) {
        const key = initial(item.name, language);
        const group = map.get(key);
        if (group) group.push(item);
        else map.set(key, [item]);
      }
    }
    return map;
  }, [items, enabled, language]);
  const letters = useMemo(() => [...groups.keys()].sort(new Intl.Collator(language).compare), [groups, language]);
  const available = letters.length > 1;
  if (letter && (!available || !groups.has(letter))) setLetter('');
  if (open && !available) setOpen(false);
  return {
    items: available ? groups.get(letter) ?? items : items,
    letter, setLetter, open, setOpen, letters, available,
  };
}

export function ProductInitial({ picker }: { picker: ReturnType<typeof useProductInitial> }) {
  const { t } = useLanguage();
  const title = useId();
  if (!picker.available) return null;
  const label = t('Ürünün baş harfini seç', 'Choose product initial');
  const clear = t('Harf filtresini kaldır', 'Clear initial filter');
  const { letter, open, setOpen, setLetter, letters } = picker;
  return <>
    <Button variant={letter ? 'contained' : 'outlined'} color={letter ? 'primary' : 'inherit'}
      aria-label={letter ? `${letter} · ${clear}` : label} aria-haspopup={letter ? undefined : 'dialog'}
      onClick={() => letter ? setLetter('') : setOpen(true)}
      sx={{ minWidth: 48, height: 48, p: 0.5, borderRadius: '10px', fontWeight: 700 }}>
      {letter || 'A–Z'}{letter && <CloseIcon sx={{ fontSize: 16 }}/>}
    </Button>
    <Dialog open={open} onClose={() => setOpen(false)} aria-labelledby={title} fullWidth maxWidth="xs"
      slotProps={{ paper: { sx: { m: 1.5, width: 'calc(100% - 24px)' } } }}>
      <DialogTitle id={title} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', p: 1.5 }}>
        {label}
        <IconButton aria-label={t('Kapat', 'Close')} onClick={() => setOpen(false)} sx={{ width: 48, height: 48 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(48px,1fr))', gap: 0.75, px: 1.5, pb: 1.5, overflowY: 'auto' }}>
        {letters.map(key => <Button key={key} variant="outlined" color="inherit"
          sx={{ minWidth: 48, minHeight: 48, px: 0, fontSize: 18, textTransform: 'none' }}
          onClick={() => { setLetter(key); setOpen(false); }}>{key}</Button>)}
      </Box>
    </Dialog>
  </>;
}
