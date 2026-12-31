/**
 * Tedarikçi karnesinin nedeni: önceki döneme göre ne değişti, sorun hangi
 * üründen geliyor, aynı ürünü kim sorunsuz getiriyor.
 * Sözleşme: docs/sozlesme/tedarikci-karnesi-nedeni.md
 */
import { Box, Button, Collapse, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';

import { StatusBadge } from '../../../components/ui';
import { currentLocale, t, tx } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { permilleText, rateText, type SupplierMeasure, type SupplierProblem, type SupplierProductProblem, type SupplierScorecard } from '../../../lib/purchasing';

const MEASURE_LABEL: Record<SupplierMeasure, string> = {
  ON_TIME: tx('Zamanında teslim'),
  FILL: tx('Karşılama'),
  REJECT: tx('Geri çevrilen'),
  PRICE: tx('Fiyat sapması'),
  LEAD: tx('Ortalama teslim süresi'),
};

const measureText = (m: SupplierMeasure, v: number) => (m === 'PRICE' ? permilleText(v) : m === 'LEAD' ? t('{n} gün', { n: v.toLocaleString(currentLocale()) }) : rateText(v));

export function SupplierChange({ change }: { change: NonNullable<SupplierScorecard['change']> }) {
  // Yeni sunucunun tanınmayan ölçütü ham kodla yazılmaz.
  const items = change.items.filter((i) => MEASURE_LABEL[i.measure]);
  return (
    <>
      <Typography variant="body2" color="text.secondary">
        {!change.compared
          ? t('Kıyaslamak için bu dönemde de önceki dönemde de en az üç sipariş gerekir.')
          : `${t('Karşılaştırılan dönem: {bas} – {bit}.', { bas: fmtDate(change.previous.from), bit: fmtDate(change.previous.to) })}${items.length ? '' : ` ${change.overdue ? t('Gelen siparişlerde belirgin bir değişiklik yok.') : t('Belirgin bir değişiklik yok.')}`}`}
        {!!change.compared && !!change.overdue && ` ${t('Günü geçmiş {n} sipariş tamamlanmadı, bu kıyasa daha tam girmedi.', { n: change.overdue })}`}
      </Typography>
      {!!items.length && (
        <Stack component="ul" spacing={1} sx={{ m: 0, mt: 1, p: 0, listStyle: 'none' }}>
          {items.map((i) => (
            <Stack key={i.measure} component="li" direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={1} rowGap={0.5}>
              <Typography variant="body2">{t('{olcut}: önceden {once}, şimdi {simdi}', { olcut: t(MEASURE_LABEL[i.measure]), once: measureText(i.measure, i.before), simdi: measureText(i.measure, i.now) })}</Typography>
              <StatusBadge status={i.worse ? 'behind' : 'ontrack'} label={i.worse ? t('Kötüleşti') : t('İyileşti')} />
            </Stack>
          ))}
        </Stack>
      )}
    </>
  );
}

const countText = (p: SupplierProductProblem) =>
  [
    p.counts.LATE && t('{n} kez geç geldi', { n: p.counts.LATE }),
    p.counts.WAITING && t('{n} sipariş gününü geçti, tamamı gelmedi', { n: p.counts.WAITING }),
    p.counts.SHORT && t('{n} kez eksik geldi', { n: p.counts.SHORT }),
    p.counts.REJECTED && t('{n} kez geri çevrildi', { n: p.counts.REJECTED }),
    p.counts.DEARER && t('{n} kez siparişten pahalı yazıldı ({tutar} fazla)', { n: p.counts.DEARER, tutar: fmtMoney(p.extraPaid) }),
  ].filter(Boolean).join(', ');

const PROBLEM_TEXT: Record<SupplierProblem, (days: number) => string> = {
  LATE: (n) => t('{n} gün geç geldi', { n }),
  WAITING: (n) => t('{n} gündür bekleniyor', { n }),
  SHORT: () => t('Eksik geldi'),
  REJECTED: () => t('Geri çevrildi'),
  DEARER: () => t('Siparişten pahalı'),
};

const pct = (v: number) => `%${Math.abs(v).toLocaleString(currentLocale())}`;

function alternativeText(a: NonNullable<SupplierProductProblem['alternative']>) {
  const p = { firma: a.supplier.name, n: a.orders };
  const text = t('{firma} aynı ürünü bu dönemde {n} siparişte sorunsuz getirdi.', p);
  if (a.pricePct === null) return text;
  return `${text} ${a.pricePct > 0 ? t('Son fiyatı {oran} daha yüksek.', { oran: pct(a.pricePct) }) : a.pricePct < 0 ? t('Son fiyatı {oran} daha düşük.', { oran: pct(a.pricePct) }) : t('Son fiyatı aynı.')}`;
}

function Product({ p, onOrder, onSupplier }: { p: SupplierProductProblem; onOrder(id: string): void; onSupplier(id: string): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
      <Typography variant="body2" fontWeight={600}>{p.product.name}</Typography>
      <Typography variant="body2">{t('{toplam} siparişin {n} tanesinde sorun var: {neler}.', { toplam: p.orders, n: p.bad, neler: countText(p) })}</Typography>
      {p.alternative && <Typography variant="body2" color="text.secondary">{alternativeText(p.alternative)}</Typography>}
      <Stack direction="row" flexWrap="wrap" columnGap={1.5}>
        <Button size="small" color="inherit" aria-expanded={open} aria-controls={id} aria-label={t('Sorunlu siparişler: {urun}', { urun: p.product.name })} onClick={() => setOpen(!open)} sx={{ minHeight: 44, marginInlineStart: -0.5 }}>
          {open ? t('Siparişleri gizle') : t('Siparişleri göster')}
        </Button>
        {p.alternative && <Button size="small" onClick={() => onSupplier(p.alternative!.supplier.id)} sx={{ minHeight: 44 }}>{t('{name} karnesini aç', { name: p.alternative.supplier.name })}</Button>}
      </Stack>
      <Collapse in={open} id={id} unmountOnExit>
        <Stack component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
          {p.cases.map((c) => (
            <Stack key={c.orderId} component="li" direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={1}>
              <Link component="button" type="button" variant="body2" onClick={() => onOrder(c.orderId)} sx={{ minHeight: 44 }}>{t('Sipariş {no}', { no: c.no })}</Link>
              <Typography variant="body2" color="text.secondary">{[fmtDate(c.orderDate), ...c.problems.flatMap((x) => PROBLEM_TEXT[x]?.(c.daysLate) ?? [])].join(' · ')}</Typography>
            </Stack>
          ))}
        </Stack>
        {p.bad > p.cases.length && <Typography variant="caption" color="text.secondary">{t('En yeni {n} sipariş gösteriliyor.', { n: p.cases.length })}</Typography>}
      </Collapse>
    </Box>
  );
}

export function ProductProblems({ problems, onOrder, onSupplier }: { problems: NonNullable<SupplierScorecard['problems']>; onOrder(id: string): void; onSupplier(id: string): void }) {
  return (
    <>
      <Stack component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {problems.items.map((p) => (
          <Product key={p.product.id} p={p} onOrder={onOrder} onSupplier={onSupplier} />
        ))}
      </Stack>
      {problems.total > problems.items.length && <Typography variant="body2" color="text.secondary">{t('Sorunu tekrar eden {n} ürün daha var; önce en sık olanlar gösterildi.', { n: problems.total - problems.items.length })}</Typography>}
    </>
  );
}
