/** Arama kutusuna yazılan sipariş: eklenecekler, seçim isteyenler ve bulunamayanlar (docs/sozlesme/yazarak-siparis.md). */
import { Box, Button, Chip, Stack, Typography } from '@mui/material';

import { dropRepeat } from '../../lib/doubleTap';
import type { SaleItem } from '../../lib/pos';
import type { TypedRow } from '../../lib/typedOrder';
import { useLanguage } from './terminalLanguage';

const quote = (r: TypedRow) => `“${(r.group?.text ?? r.source).replace(/^\? /, '')}”`;

export function TypedOrderPanel({ rows, disabled, onAdd, onOpen, onPick }: {
  rows: readonly TypedRow[];
  disabled?: boolean;
  onAdd(): void;
  /** Seçim, tartı ya da fiyat isteyen ürünün penceresi. */
  onOpen(row: TypedRow): void;
  onPick(row: TypedRow, item: SaleItem): void;
}) {
  const { t } = useLanguage();
  const ready = rows.filter((r) => r.state === 'READY').reduce((n, r) => n + r.quantity, 0);
  // Dokunuştan sonra liste kalkar, yerine ürünler gelir: aynı yere ikinci dokunuş ürün eklemesin.
  return (
    <Stack component="section" aria-label={t('Yazılan sipariş', 'Typed order')} spacing={1.5} sx={{ maxWidth: 640, mx: 'auto', py: 1 }}>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, '& > li': { py: 1, borderBottom: 1, borderColor: 'divider' } }}>
        {rows.map((r, i) => (
          <Stack component="li" key={i} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{r.item ? r.item.saleUnit === 'KG' ? r.item.name : `${r.quantity} × ${r.item.name}` : quote(r)}</Typography>
              {(r.detail || r.note) && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{[r.detail, r.note && t('Not: {note}', 'Note: {note}', { note: r.note })].filter(Boolean).join(' · ')}</Typography>}
              {r.unsure && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{quote(r)}</Typography>}
              {r.state === 'NONE' && <Typography variant="body2" color="warning.main">{t('Menüde bulunamadı', 'Not found on the menu')}</Typography>}
              {r.state === 'OUT' && <Typography variant="body2" color="warning.main">{t('Şu an satılmıyor', 'Not on sale now')}</Typography>}
              {r.state === 'PICK' && <Typography variant="body2" color="text.secondary">{t('Hangisi?', 'Which one?')}</Typography>}
            </Box>
            {r.state === 'CHOICE' && <Button variant="outlined" disabled={disabled} sx={{ minHeight: 44 }} aria-label={t('{name}: seç ve ekle', '{name}: choose and add', { name: r.item!.name })} onClick={(e) => { dropRepeat(e); onOpen(r); }}>{t('Seç ve ekle', 'Choose and add')}</Button>}
            {r.state === 'PICK' && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ width: '100%' }}>
                {r.options!.map((x) => <Chip key={x.id} label={x.name} variant="outlined" disabled={disabled} onClick={(e) => { dropRepeat(e); onPick(r, x); }} sx={{ minHeight: 44, fontSize: 15 }} />)}
              </Stack>
            )}
          </Stack>
        ))}
      </Box>
      {ready > 0 && <Button variant="contained" size="large" disabled={disabled} onClick={(e) => { dropRepeat(e); onAdd(); }} sx={{ minHeight: 52, fontWeight: 700 }}>{t('{n} ürünü ekle', 'Add {n} items', { n: ready })}</Button>}
    </Stack>
  );
}
