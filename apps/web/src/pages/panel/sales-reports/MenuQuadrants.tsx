/**
 * Menü kârlılığı raporunun dört bölmeli görünümü: sağa doğru satış, yukarı
 * doğru adet başına kâr artar. Sınıfı sunucu verir; ürün yalnız kendi
 * kategorisiyle kıyaslandığı için bölmelerde ortak bir eksen değeri yoktur.
 */
import { Alert, Box, Button, Card, Link, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { t, tx } from '../../../i18n';
import { cellsForCurrency, type ReportRow, type SalesReport } from '../../../lib/salesReports';

/** Telefonda okunma sırası; geniş ekranda `area` yerini belirler. */
const QUADRANTS = [
  { kind: 'STAR', area: 'star', title: tx('Çok satan, çok kazandıran'), advice: tx('Yerini ve kalitesini koruyun.') },
  { kind: 'HIDDEN', area: 'hidden', title: tx('Az satan, çok kazandıran'), advice: tx('Menüde öne çıkarın, garson önersin.') },
  { kind: 'VOLUME', area: 'volume', title: tx('Çok satan, az kazandıran'), advice: tx('Fiyatı ya da reçete maliyetini gözden geçirin.') },
  { kind: 'WEAK', area: 'weak', title: tx('Az satan, az kazandıran'), advice: tx('Yenileyin ya da menüden çıkarmayı düşünün.') },
] as const;

const SHORT = 5;

function useShort(rows: ReportRow[]) {
  const [all, setAll] = useState(false);
  return { shown: all ? rows : rows.slice(0, SHORT), all, toggle: rows.length > SHORT ? () => setAll((x) => !x) : undefined };
}

function More({ list, count, title }: { list: ReturnType<typeof useShort>; count: number; title: string }) {
  if (!list.toggle) return null;
  const label = list.all ? t('Daha az göster') : t('Tümünü göster ({n})', { n: count });
  return <Button className="no-print" size="small" aria-expanded={list.all} aria-label={`${title}: ${label}`} onClick={list.toggle} sx={{ alignSelf: 'flex-start', minHeight: 44 }}>{label}</Button>;
}

function Quadrant({ quadrant, rows, currency, open }: { quadrant: (typeof QUADRANTS)[number]; rows: ReportRow[]; currency?: string | null; open(row: ReportRow): void }) {
  const list = useShort(rows);
  const cell = cellsForCurrency(currency);
  const title = t(quadrant.title);
  return (
    <Card component="section" aria-label={title} sx={{ gridArea: { md: quadrant.area }, p: 2, minWidth: 0, breakInside: 'avoid' }}>
      <Stack direction="row" justifyContent="space-between" spacing={1}>
        <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>{title}</Typography>
        <Typography sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{t('{n} ürün', { n: rows.length })}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t(quadrant.advice)}</Typography>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">{t('Bu dönemde ürün yok.')}</Typography>
      ) : (
        <Stack>
          {list.shown.map((row, i) => (
            <Box key={i} sx={{ py: 1, borderTop: 1, borderColor: 'divider', display: 'flex', gap: 1.5, justifyContent: 'space-between' }}>
              <Box sx={{ minWidth: 0 }}>
                <Link component="button" type="button" underline="hover" color="inherit" onClick={() => open(row)} sx={{ fontWeight: 500, textAlign: 'start', overflowWrap: 'anywhere', minHeight: 28 }}>{String(row.label)}</Link>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
                  {String(row.category)} · {t('kategorinin {oran} kadarı', { oran: cell('percent', row.categoryShare) })}
                </Typography>
              </Box>
              <Box sx={{ textAlign: 'end', flexShrink: 0 }}>
                <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{cell('money', row.unitProfit)}</Typography>
                <Typography variant="caption" color="text.secondary">{t('ortalama {tutar}', { tutar: cell('money', row.categoryProfit) })}</Typography>
              </Box>
            </Box>
          ))}
          <More list={list} count={rows.length} title={title} />
        </Stack>
      )}
    </Card>
  );
}

/** Kıyasa girmeyen ürünler: eksiği tamamlanabilecekse reçetesine gidilir. */
function LeftOut({ title, text, rows }: { title: string; text: string; rows: ReportRow[] }) {
  const list = useShort(rows);
  if (!rows.length) return null;
  return (
    <Card component="section" aria-label={title} sx={{ p: 2 }}>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600 }}>{title} · {t('{n} ürün', { n: rows.length })}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{text}</Typography>
      <Stack component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {list.shown.map((row, i) => (
          <Stack key={i} component="li" direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ minHeight: 44, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{String(row.label)}</Typography>
            {typeof row._recipe === 'string' && row._recipe.startsWith('/panel/') && (
              <Button className="no-print" component={RouterLink} to={row._recipe} size="small" aria-label={t('{urun}: reçeteyi aç', { urun: String(row.label) })} sx={{ flexShrink: 0, minHeight: 44 }}>{t('Reçeteyi aç')}</Button>
            )}
          </Stack>
        ))}
      </Stack>
      <More list={list} count={rows.length} title={title} />
    </Card>
  );
}

export function MenuQuadrants({ data, open }: { data: SalesReport; open(row: ReportRow): void }) {
  const of = (kind: string) => data.rows.filter((r) => String(r._kind) === kind);
  // Maliyet hiç görünmüyorsa bölmeler boş kalır: nedeni yazılır.
  if (data.costInfo && data.costInfo.state !== 'OK') return <Alert severity="info" sx={{ mb: 2.5 }}>{data.costInfo.text}</Alert>;
  const axis = { fontSize: 13, color: 'text.secondary', display: { xs: 'none', md: 'block' } } as const;
  return (
    <Box component="section" aria-label={t('Dört bölmeli görünüm')} sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, gridTemplateAreas: { md: '"az cok" "hidden star" "weak volume"' } }}>
        <Typography sx={{ ...axis, gridArea: 'az' }}>{t('Az satan')}</Typography>
        <Typography sx={{ ...axis, gridArea: 'cok', textAlign: 'end' }}>{t('Çok satan')}</Typography>
        {QUADRANTS.map((q) => <Quadrant key={q.kind} quadrant={q} rows={of(q.kind)} currency={data.currency} open={open} />)}
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ my: 1 }}>{t('Sağdaki tutar bir adetten kalan kârdır; altında aynı kategorinin ortalaması yazar.')}</Typography>
      <Stack spacing={1.5}>
        <LeftOut title={t('Maliyeti eksik')} text={t('Reçetesini ve malzeme fiyatlarını tamamlayın.')} rows={of('NO_COST')} />
        <LeftOut title={t('Kıyas için ürün az')} text={t('Kıyas için kategoride en az üç ürün satılmış, en az ikisinin maliyeti biliniyor olmalı.')} rows={of('FEW')} />
      </Stack>
      {data.costInfo?.text && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{data.costInfo.text}</Typography>}
    </Box>
  );
}
