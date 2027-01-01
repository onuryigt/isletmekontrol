/**
 * Kullanıma göre kritik seviye: uyarısı geç ya da boşuna gelen ve seviyesi hiç
 * yazılmamış ürünler, önerilen miktar ve seçilenleri tek seferde yazma
 * (docs/sozlesme/kritik-seviye-onerisi.md). Söylenecek bir şey yoksa görünmez.
 */
import { Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { isOldServer } from '../../../lib/accountCollection';
import { fmtNumber } from '../../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { fmtQty, parseQty, STOCK_INVALIDATE, stockQs } from '../../../lib/stock';
import { QtyField } from './common';
import { type CriticalFilter, qtyText } from './levels2';

const touch = { minHeight: 44 };

export interface LevelAdviceItem {
  productId: string;
  name: string;
  unit: { id: string; abbreviation: string };
  branchId: string;
  branchName: string;
  quantity: number;
  criticalLevel: number | null;
  maxLevel: number | null;
  waitDays: number;
  waitKnown: boolean;
  supplierName: string | null;
  /** Malın geldiği yer: tedarikçi, başka şube ya da şubenin mutfağı. */
  source?: 'SUPPLIER' | 'TRANSFER' | 'KITCHEN';
  canEdit: boolean;
  /** `LOW`: uyarı geç gelir. `MISSING`: seviye yok. `HIGH`: mal haftalarca yetecekken uyarır. */
  /** Başka şubeden gelende süre talepten teslime mi (`ASKED`), şubeye gelen sevklerin aralığı mı (`ROUND`). */
  waitBasis?: 'ASKED' | 'ROUND' | null;
  kind: 'LOW' | 'MISSING' | 'HIGH';
  perDay: number;
  need: number;
  suggested: number;
  suggestedMax: number | null;
}
export interface LevelAdviceList {
  windowDays: number;
  counts: Record<LevelAdviceItem['kind'], number>;
  unknownBranches: string[];
  items: LevelAdviceItem[];
}
interface Line { productId: string; branchId: string; criticalLevel: number; maxLevel?: number; seenCritical: number | null }

const keyOf = (i: LevelAdviceItem) => `${i.branchId}|${i.productId}`;
/** Yazılan miktar azamiyi geçiyorsa birlikte yazılacak azami. */
const maxFor = (i: LevelAdviceItem, value: number | null) => (value !== null && i.maxLevel !== null && value > i.maxLevel ? Math.max(i.suggestedMax ?? 0, value) : undefined);

function why(i: LevelAdviceItem): string {
  const qty = (n: number) => `${fmtQty(n)} ${i.unit.abbreviation}`;
  const perDay = `${fmtNumber(i.perDay, i.perDay < 1 ? 3 : 1)} ${i.unit.abbreviation}`;
  if (i.kind === 'HIGH') return t('Seviye {seviye}, günde {hiz} kullanılıyor: {n} gün yetecek mal varken uyarır.', { seviye: qty(i.criticalLevel!), hiz: perDay, n: fmtNumber(Math.floor(i.criticalLevel! / i.perDay), 0) });
  const wait = i.source === 'KITCHEN' ? t('Mutfakta yapılıyor, bir gün önceden yapılır sayıldı.')
    : i.source === 'TRANSFER' && i.waitBasis === 'ROUND' ? t('Şubeye genelde {n} günde bir sevk geliyor.', { n: i.waitDays })
    : i.source === 'TRANSFER' ? t('Başka şubeden genelde {n} günde geliyor.', { n: i.waitDays })
    : i.waitKnown ? t('Mal genelde en çok {n} günde geliyor.', { n: i.waitDays }) : t('Malın kaç günde geldiği bilinmiyor, {n} gün sayıldı.', { n: i.waitDays });
  if (i.kind === 'MISSING') return `${t('Seviye yazılmamış, günde {hiz} kullanılıyor.', { hiz: perDay })} ${wait}`;
  return `${wait} ${t('Bu sürede {miktar} kullanılıyor, seviye {seviye}: uyarı geç gelir.', { miktar: qty(Number(i.need.toPrecision(3))), seviye: qty(i.criticalLevel!) })}`;
}

function AdviceDialog({ d, onClose, onStale }: { d: LevelAdviceList; onClose(): void; onStale(): Promise<LevelAdviceList | undefined> }) {
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  // Arkada liste yenilense de kişinin baktığı satırlar değişmez.
  const [items, setItems] = useState(d.items);
  const editable = items.filter((i) => i.canEdit);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(editable.map(keyOf)));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [keyOf(i), qtyText(i.suggested)])));
  const [bad, setBad] = useState<string | null>(null);
  const save = useAccountMutation((api, list: Line[]) => api.put('/stock/levels/advice', { items: list }), STOCK_INVALIDATE);
  const many = new Set(items.map((i) => i.branchId)).size > 1;
  const more = Object.values(d.counts).reduce((a, b) => a + b, 0) - items.length;
  const pick = (key: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(key); else n.delete(key); return n; });
  /** Seviye bu arada değişmiş: yeni hâli gösterilir, yazılan miktarlar kalır; değişen ve yeni gelen satır seçilmez. */
  const refresh = async () => {
    const fresh = (await onStale())?.items;
    if (!fresh) return;
    const before = new Map(items.map((i) => [keyOf(i), i.criticalLevel]));
    setPicked((p) => new Set(fresh.filter((i) => p.has(keyOf(i)) && before.get(keyOf(i)) === i.criticalLevel).map(keyOf)));
    setValues((v) => ({ ...Object.fromEntries(fresh.map((i) => [keyOf(i), qtyText(i.suggested)])), ...v }));
    setItems(fresh);
  };
  const submit = () => {
    const list: Line[] = [];
    for (const i of editable) {
      const key = keyOf(i);
      if (!picked.has(key)) continue;
      const criticalLevel = parseQty(values[key]);
      if (!criticalLevel) return setBad(key);
      const maxLevel = maxFor(i, criticalLevel);
      list.push({ productId: i.productId, branchId: i.branchId, criticalLevel, seenCritical: i.criticalLevel, ...(maxLevel === undefined ? {} : { maxLevel }) });
    }
    save.mutate(list, { onSuccess: onClose, onError: () => void refresh() });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={phone}>
      <DialogTitle>{t('Kullanıma göre kritik seviye')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          {t('Öneri, son {n} günün kullanımından bulunur: uyarı geldiği gün sipariş verirseniz mal gelene kadar yeter.', { n: d.windowDays })}
        </Typography>
        {editable.length > 1 && (
          <FormControlLabel
            sx={touch}
            control={<Checkbox checked={picked.size === editable.length} indeterminate={picked.size > 0 && picked.size < editable.length} onChange={(e) => setPicked(new Set(e.target.checked ? editable.map(keyOf) : []))} disabled={save.isPending} />}
            label={t('Hepsini seç')}
          />
        )}
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {items.map((i) => {
            const key = keyOf(i);
            const label = many ? `${i.name} · ${i.branchName}` : i.name;
            const max = maxFor(i, parseQty(values[key]));
            return (
              <Box component="li" key={key} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', display: 'grid', gridTemplateColumns: { xs: 'auto 1fr', sm: 'auto 1fr 150px' }, columnGap: 1, rowGap: 1 }}>
                <Box sx={{ ml: -1.25, width: 44 }}>
                  {i.canEdit && <Checkbox checked={picked.has(key)} onChange={(e) => pick(key, e.target.checked)} disabled={save.isPending} slotProps={{ input: { 'aria-label': label } }} sx={{ width: 44, height: 44 }} />}
                </Box>
                <Box sx={{ minWidth: 0, pt: 1.25, overflowWrap: 'anywhere' }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    <bdi>{i.name}</bdi>
                    {many && <Typography component="span" variant="body2" color="text.secondary"> · <bdi>{i.branchName}</bdi></Typography>}
                  </Typography>
                  <Typography variant="body2">{why(i)}</Typography>
                  {i.kind !== 'HIGH' && i.quantity <= i.suggested && <Typography variant="body2" color="error">{t(i.source === 'KITCHEN' ? 'Elde {miktar} var: yapma zamanı.' : 'Elde {miktar} var: sipariş zamanı.', { miktar: `${fmtQty(i.quantity)} ${i.unit.abbreviation}` })}</Typography>}
                  {max !== undefined && <Typography variant="body2" color="text.secondary">{t('Azami seviye de {miktar} olur.', { miktar: `${fmtQty(max)} ${i.unit.abbreviation}` })}</Typography>}
                </Box>
                <Box sx={{ gridColumn: { xs: 2, sm: 'auto' }, pt: { sm: 1.25 } }}>
                  <QtyField
                    label={t('Kritik seviye')}
                    value={values[key]}
                    onChange={(v) => { setValues((s) => ({ ...s, [key]: v })); setBad(null); }}
                    unit={i.unit.abbreviation}
                    disabled={!i.canEdit || !picked.has(key) || save.isPending}
                    {...(bad === key ? { error: true, helperText: t('Sıfırdan büyük bir miktar yazın.') } : {})}
                    slotProps={{ htmlInput: { 'aria-label': `${label}: ${t('Kritik seviye')}` } }}
                    fullWidth
                  />
                </Box>
              </Box>
            );
          })}
        </Box>
        {more > 0 && <Typography variant="body2" color="text.secondary">{t('{n} satır daha var; bunları yazınca görünür.', { n: more })}</Typography>}
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending} sx={touch}>{editable.length ? t('Vazgeç') : t('Kapat')}</Button>
        {editable.length > 0 && <Button variant="contained" onClick={submit} disabled={save.isPending || !picked.size} sx={touch}>{t('Seçilenleri yaz ({n})', { n: picked.size })}</Button>}
      </DialogActions>
    </Dialog>
  );
}

export function LevelAdvice({ filter }: { filter: CriticalFilter }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const qs = stockQs(filter);
  const q = useAccountQuery<LevelAdviceList>('stock-levels', `/stock/levels/advice${qs}`, true, ['advice', qs]);
  if (q.error) return isOldServer(q.error) ? null : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  if (!d?.items?.length) return null;
  const { LOW, MISSING, HIGH } = d.counts;
  return (
    <Card component="section" aria-labelledby={id} sx={{ p: 2, mb: 2 }}>
      <Typography id={id} variant="subtitle1" component="h2">{t('Kullanıma göre kritik seviye')}</Typography>
      <Typography variant="body2" color="text.secondary">
        {[
          LOW > 0 && t('{n} üründe seviye az: uyarı geldiğinde mal yetişmeden biter.', { n: LOW }),
          MISSING > 0 && t('Düzenli kullanılan {n} üründe seviye yazılmamış.', { n: MISSING }),
          HIGH > 0 && t('{n} üründe seviye çok: boşuna uyarır.', { n: HIGH }),
          d.unknownBranches.length > 0 && t('Satışları stokta eksik göründüğü için bakılmayan şube: {subeler}.', { subeler: d.unknownBranches.join(', ') }),
        ].filter(Boolean).join(' ')}
      </Typography>
      <Button onClick={() => setOpen(true)} sx={{ ...touch, ml: -1 }}>{t('Önerilen seviyeleri göster')}</Button>
      {open && <AdviceDialog d={d} onClose={() => setOpen(false)} onStale={async () => (await q.refetch()).data} />}
    </Card>
  );
}
