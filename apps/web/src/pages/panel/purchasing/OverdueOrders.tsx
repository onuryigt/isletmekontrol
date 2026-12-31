/**
 * Günü geçtiği halde yolda sayılan siparişler: ürünü sipariş önerisinden
 * düşürür, mal gelmezse kimse fark etmez (docs/sozlesme/geciken-siparis-onerisi.md).
 */
import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { fmtDate } from '../../../lib/format';
import type { OverdueSupply, SuggestionItem } from '../../../lib/purchasing';
import { fmtQty, fmtUnitCost } from '../../../lib/stock';

const FIRST = 3;
const LINK = { minHeight: 44, px: 0, textAlign: 'start' } as const;

function Consequence({ i }: { i: OverdueSupply['items'][number] }) {
  const qty = (n: number) => `${fmtQty(n)} ${i.unit}`;
  const p = { urun: i.product.name, miktar: qty(i.quantity), gun: i.runsOut ? fmtDate(i.runsOut) : '', gereken: qty(i.needed), oneri: qty(i.suggested), nolar: i.alsoLate?.join(', ') ?? '' };
  // Aynı ürünü birden çok geciken sipariş getirecekse gün ve ihtiyaç hepsi içindir; her birinde ayrıca istenmez.
  if (p.nolar)
    return (
      <Typography component="li" variant="body2">
        {t('{urun}: {miktar} bekleniyor.', p)}{' '}
        {i.runsOut ? `${t('{nolar} ile birlikte gelmezse {gun} günü biter.', p)} ` : ''}
        {i.suggested > 0 ? t('{nolar} ile birlikte gelmezse öneri {oneri} yerine toplam {gereken} olmalı.', p) : t('{nolar} ile birlikte gelmezse toplam {gereken} sipariş gerekir.', p)}
      </Typography>
    );
  return (
    <Typography component="li" variant="body2">
      {i.runsOut ? t('{urun}: {miktar} bekleniyor. Gelmezse {gun} günü biter.', p) : t('{urun}: {miktar} bekleniyor.', p)}{' '}
      {i.suggested > 0 ? t('Öneri {oneri} yerine {gereken} olmalı.', p) : t('Yeniden {gereken} sipariş gerekir.', p)}
    </Typography>
  );
}

function ignoredText(items: OverdueSupply['items']) {
  const missing = items.filter((i) => i.listed === false);
  if (!missing.length) return t('Gelmeyecek sayıldı; ürünleri aşağıda öneriliyor.');
  return t('Gelmeyecek sayıldı. Başka siparişle geleceği sayılan ürünler yine önerilmiyor: {urunler}.', { urunler: missing.map((i) => i.product.name).join(', ') });
}

function Order({ o, busy, onOpen, onToggle }: { o: OverdueSupply; busy: boolean; onOpen(): void; onToggle(): void }) {
  const [all, setAll] = useState(false);
  return (
    <Box component="li" sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{o.no} · {o.supplier.name}</Typography>
      <Typography variant="body2" color="text.secondary">
        {o.expectedDate ? t('{gun} günü gelecekti, {n} gün gecikti.', { gun: fmtDate(o.expectedDate), n: o.days }) : t('{gun} günü verildi, teslim günü yazılmamış.', { gun: fmtDate(o.orderDate) })}
        {o.expectedDate && o.days <= o.delayDays ? ` ${t('Bu tedarikçi genelde {n} gün geciktirir.', { n: o.delayDays })}` : ''}
        {o.sent ? '' : ` ${t('Tedarikçiye gönderildiği işaretlenmemiş.')}`}
      </Typography>
      {o.ignored ? (
        <Typography variant="body2">{ignoredText(o.items)}</Typography>
      ) : (
        <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5 }}>
          {(all ? o.items : o.items.slice(0, FIRST)).map((i) => <Consequence key={i.product.id} i={i} />)}
        </Box>
      )}
      <Stack direction="row" useFlexGap flexWrap="wrap" sx={{ columnGap: 1, rowGap: 0.5, mt: 0.5 }}>
        <Button variant="outlined" size="small" disabled={busy} onClick={onToggle} aria-label={o.ignored ? t('{no} siparişini hesaba kat', { no: o.no }) : t('{no} siparişini gelmeyecek say', { no: o.no })} sx={{ minHeight: 44 }}>
          {o.ignored ? t('Hesaba kat') : t('Gelmeyecek say')}
        </Button>
        <Button size="small" color="inherit" onClick={onOpen} aria-label={t('{no} siparişini aç', { no: o.no })} sx={{ minHeight: 44 }}>{t('Siparişi aç')}</Button>
        {!o.ignored && o.items.length > FIRST && (
          <Button size="small" color="inherit" onClick={() => setAll(!all)} aria-expanded={all} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: o.items.length })}</Button>
        )}
      </Stack>
    </Box>
  );
}

export function OverdueOrders({ orders, busy, onOpen, onIgnore }: { orders: OverdueSupply[]; busy: boolean; onOpen(id: string): void; /** Gelmeyecek sayılan siparişlerin tamamı. */ onIgnore(ids: string[]): void }) {
  if (!orders.length) return null;
  const ignored = orders.filter((o) => o.ignored).map((o) => o.id);
  return (
    <Card variant="outlined" component="section" aria-labelledby="geciken-siparisler" sx={{ p: 1.5, mb: 2 }}>
      <Typography id="geciken-siparisler" variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>{t('Geciken siparişler')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t('Bu siparişler gelmedi ama yolda sayılıyor; ürünleri bu yüzden önerilmiyor ya da az öneriliyor.')}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {orders.map((o) => <Order key={o.id} o={o} busy={busy} onOpen={() => onOpen(o.id)} onToggle={() => onIgnore(o.ignored ? ignored.filter((id) => id !== o.id) : [...ignored, o.id])} />)}
      </Box>
    </Card>
  );
}

/** Satırda: gelmeyecek sayılan sipariş ve aynı tedarikçiye yeniden yazmamak için başkası. */
export function WithoutOrders({ item: i, supplierId, canOrder, onSupplier }: { item: SuggestionItem; supplierId: string; canOrder: boolean; onSupplier(id: string): void }) {
  if (!i.withoutOrders?.length) return null;
  const other = i.alternative;
  return (
    <Alert severity="info" sx={{ mt: 1, mb: 1.5 }}>
      {i.withoutOrders.map((o) => (
        <Typography key={o.id} variant="body2">{t('{no} gelmeyecek sayıldı. O da gelirse {miktar} fazla olur.', { no: o.no, miktar: `${fmtQty(o.quantity)} ${i.unit.abbreviation}` })}</Typography>
      ))}
      {other && supplierId !== other.supplier.id && (
        <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" sx={{ columnGap: 2 }}>
          <Typography variant="body2">
            {other.arrival ? t('{tedarikci} {gun} günü getirebilir', { tedarikci: other.supplier.name, gun: fmtDate(other.arrival) }) : t('Bu ürünü {tedarikci} de satıyor', { tedarikci: other.supplier.name })}
            {other.unitPrice !== null && ` (${fmtUnitCost(other.unitPrice)} / ${i.unit.abbreviation})`}.
          </Typography>
          {canOrder && <Button color="inherit" onClick={() => onSupplier(other.supplier.id)} sx={LINK}>{t('{tedarikci} firmasından al', { tedarikci: other.supplier.name })}</Button>}
        </Stack>
      )}
    </Alert>
  );
}
