/**
 * POS-2 geriye dönük (d1c, Kardo `barcode_search` seçim listesi): okutulan
 * boy barkodu birden çok üründe tanımlıysa "Hangi ürün?" listesi açılır.
 * Liste sunucunun `POS_BARCODE_AMBIGUOUS` yanıtındaki adaylardır (ad, boy,
 * o boyla fiyat). İlk aday odaklı gelir: Enter ilk ürünü ekler; ok tuşları
 * ve 1–9 ile seçilir, Esc kapatır. Seçilen ürün okutulan boyla eklenir.
 */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography, useMediaQuery, useTheme } from '@mui/material';
import { type KeyboardEvent, useEffect, useId, useRef } from 'react';

import { useDs } from '../../design/ds';
import type { BarcodeCandidate } from '../../lib/pos';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import { useLanguage } from './terminalLanguage';

export interface BarcodeChoice {
  code: string;
  candidates: BarcodeCandidate[];
  /** Çarpanla okutulduysa adet. */
  quantity?: number;
}

/** Hata gövdesinden adaylar (bozuk ya da eski sunucu yanıtında boş liste). */
export function barcodeCandidatesOf(details: unknown): BarcodeCandidate[] {
  const list = (details as { candidates?: unknown } | null | undefined)?.candidates;
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is BarcodeCandidate => !!c && typeof c.menuItemId === 'string' && typeof c.name === 'string' && typeof c.unitPrice === 'number');
}

export function BarcodeChoiceDialog({ choice, onPick, onClose }: { choice: BarcodeChoice; onPick(c: BarcodeCandidate): void; onClose(): void }) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const titleId = useId();
  const hintId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const list = choice.candidates;

  useEffect(() => {
    // Açılınca ilk aday odakta: Enter ilk ürünü ekler.
    const t = window.setTimeout(() => refs.current[0]?.focus(), 0);
    return () => window.clearTimeout(t);
  }, []);

  const onKey = (e: KeyboardEvent) => {
    const at = refs.current.findIndex((r) => r === document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = at < 0 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      refs.current[next]?.focus();
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= list.length) {
      e.preventDefault();
      onPick(list[Number(e.key) - 1]);
    } else if (e.key === 'Enter' && at < 0) {
      e.preventDefault();
      onPick(list[0]);
    }
  };

  return (
    <Dialog open onClose={onClose} aria-labelledby={titleId} aria-describedby={hintId} fullScreen={fullScreen} fullWidth maxWidth="xs" onKeyDown={onKey}>
      <DialogTitle id={titleId}>{tr('Hangi ürün?', 'Which item?')}</DialogTitle>
      <DialogContent>
        <Typography id={hintId} variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {tr('{code} barkodu {n} üründe tanımlı.', 'Barcode {code} is set on {n} items.', { code: choice.code, n: list.length })}{' '}
          {list[0]?.portionName ? `${tr('Seçilen boy: {portion}.', 'Portion: {portion}.', { portion: list[0].portionName })} ` : ''}
          {choice.quantity ? `${tr('Eklenecek adet: {n}.', 'Quantity to add: {n}.', { n: choice.quantity })} ` : ''}
          {tr('Enter ilk ürünü ekler.', 'Enter adds the first item.')}
        </Typography>
        <Box component="ul" aria-label={tr('Barkodun ürünleri', 'Items with this barcode')} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1 }}>
          {list.map((c, i) => (
            <li key={c.menuItemId}>
              <Box
                component="button"
                type="button"
                ref={(el: HTMLButtonElement | null) => {
                  refs.current[i] = el;
                }}
                onClick={() => onPick(c)}
                aria-label={`${c.name} (${c.portionName}), ${fmtMoney(c.unitPrice, currency)}`}
                aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
                sx={{
                  width: '100%',
                  minHeight: 56,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  px: 1.5,
                  py: 1,
                  borderRadius: 2,
                  border: `1px solid ${ds.line2}`,
                  bgcolor: ds.surface,
                  color: 'text.primary',
                  font: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                  '&:hover': { bgcolor: ds.accentSoft },
                  '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 2, bgcolor: ds.accentSoft },
                }}
              >
                {i < 9 && (
                  <Box component="span" aria-hidden sx={{ width: 28, height: 28, borderRadius: 1, display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 600, bgcolor: ds.line2, flexShrink: 0 }}>
                    {i + 1}
                  </Box>
                )}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography fontWeight={600} noWrap>
                    {c.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {c.portionName}
                  </Typography>
                </Box>
                <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {fmtMoney(c.unitPrice, currency)}
                </Typography>
              </Box>
            </li>
          ))}
        </Box>
      </DialogContent>
      <DialogActions sx={{ pb: 'max(8px, env(safe-area-inset-bottom))' }}>
        <Button onClick={onClose} sx={{ minHeight: 48 }}>
          {tr('Vazgeç', 'Cancel')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
