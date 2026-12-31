/**
 * Elle stok girişinde alışılmış mal: seçilen tedarikçiden genelde alınanlar tek dokunuşla satır olur,
 * olağanın çok dışındaki miktar satırın altında söylenir. İkisi de kaydı durdurmaz.
 */
import AddIcon from '@mui/icons-material/Add';
import { Button, Stack, Typography } from '@mui/material';
import { type MouseEvent, useRef } from 'react';

import { t } from '../../../i18n';
import { convertQty, type EntryUsual, fmtQty, type LookupProduct } from '../../../lib/stock';

type Item = EntryUsual['suppliers'][number]['items'][number];
interface Unit { id: string; abbreviation: string; ratio: number }

const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');

export function usualOf(usual: EntryUsual | undefined, supplier: string): Item[] {
  const key = nameKey(supplier);
  return (key && usual?.suppliers?.find((s) => nameKey(s.name) === key)?.items) || [];
}

/** Bu kadar kat dışarıdaki miktar büyük olasılıkla yanlış birim ya da fazladan sıfırdır. */
const FAR = 3;

export function oddQuantity(usual: EntryUsual | undefined, productId: string, quantity: number | null, unit: Unit, stockUnit: Unit): string | null {
  const range = usual?.ranges?.find((r) => r.productId === productId);
  if (!range || !quantity || quantity <= 0) return null;
  const base = convertQty(quantity, unit, stockUnit);
  if (base <= range.high * FAR && base >= range.low / FAR) return null;
  const show = (n: number) => fmtQty(convertQty(n, stockUnit, unit));
  return range.low === range.high
    ? t('Bu depoya genelde {miktar} {birim} girilir. Miktarı ve birimi kontrol edin.', { miktar: show(range.low), birim: unit.abbreviation })
    : t('Bu depoya genelde {az} ile {cok} {birim} arası girilir. Miktarı ve birimi kontrol edin.', { az: show(range.low), cok: show(range.high), birim: unit.abbreviation });
}

const DOUBLE_MS = 500;
const DOUBLE_PX = 24;

export function UsualItems({ supplier, items, products, units, some, onAdd }: { supplier: string; items: Item[]; products: LookupProduct[]; units: Unit[]; /** Girişte satır var: kalanlar eksik olabilir. */ some: boolean; onAdd(items: Item[]): void }) {
  // Eklenen ürünün düğmesi kalkar, sıradaki onun yerine kayar: aynı yere hızlı ikinci dokunuş onu da eklemesin.
  const last = useRef<{ at: number; x: number; y: number } | null>(null);
  const guard = (e: MouseEvent) => {
    if (!e.detail) return; // klavye
    const [p, now] = [last.current, Date.now()];
    if (p && now - p.at < DOUBLE_MS && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DOUBLE_PX) return e.stopPropagation();
    last.current = { at: now, x: e.clientX, y: e.clientY };
  };
  const title = some ? t('{firma} ile genelde bunlar da gelir', { firma: supplier }) : t('{firma} firmasından genelde alınanlar', { firma: supplier });
  return (
    <Stack component="section" aria-label={title} spacing={1} sx={{ pb: 1 }}>
      <Typography variant="body2" color="text.secondary">
        {title}
      </Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} onClickCapture={guard}>
        {items.map((i) => {
          const name = products.find((p) => p.id === i.productId)?.name ?? '';
          return (
            <Button key={i.productId} variant="outlined" color="inherit" startIcon={<AddIcon />} onClick={() => onAdd([i])} sx={{ minHeight: 44, textAlign: 'start' }}>
              {name} · {fmtQty(i.quantity)} {units.find((u) => u.id === i.unitId)?.abbreviation}
            </Button>
          );
        })}
        {items.length > 1 && (
          <Button onClick={() => onAdd(items)} sx={{ minHeight: 44 }}>
            {t('Hepsini ekle ({n})', { n: items.length })}
          </Button>
        )}
      </Stack>
    </Stack>
  );
}
