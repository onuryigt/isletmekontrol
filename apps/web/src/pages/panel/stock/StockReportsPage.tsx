/**
 * Stok raporları: satın alma, stok, sayım ve maliyet raporlarının tek listesi.
 * Raporların kendisi ilgili sayfalardadır; kart o sayfayı doğru görünümde açar.
 */
import SearchIcon from '@mui/icons-material/Search';
import { Box, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, PageHeader } from '../../../components/common';
import { hasBranches } from '../../../lib/businessModel';
import { searchKey } from '../../../lib/searchKey';
import { useAccess } from '../../../lib/session';
import { PRODUCTION_PATH } from '../../../lib/production';
import { PURCHASING_PATH } from '../../../lib/purchasing';
import { STOCK_PATHS } from '../../../lib/stock';
import { STOCK2_PATHS } from '../../../lib/stock2';
import { t, tx } from '../../../i18n';
import { reportGrid, ReportCardLink } from '../sales-reports/SalesReportsHub';

interface StockReport { to: string; title: string; text: string; branches?: boolean }

export const STOCK_REPORTS: { group: string; items: StockReport[] }[] = [
  {
    group: tx('Stok durumu'),
    items: [
      { to: STOCK_PATHS.levels, title: tx('Eldeki stok ve değeri'), text: tx('Depo depo miktar, son maliyet ve toplam değer.') },
      { to: `${STOCK_PATHS.levels}?kritik=1`, title: tx('Kritik seviyedeki ürünler'), text: tx('Belirlediğiniz seviyenin altına düşen ürünler.') },
      { to: `${STOCK_PATHS.levels}?gorunum=matris`, title: tx('Şube matrisi'), text: tx('Ürünler satırda, şubeler sütunda; miktarlar yan yana.'), branches: true },
      { to: `${STOCK_PATHS.levels}?gorunum=kritik`, title: tx('Şubeler geneli kritik'), text: tx('Bütün şubelerin eksik ürünleri ve önerilen sipariş miktarı.'), branches: true },
      { to: STOCK_PATHS.lots, title: tx('Partiler ve son kullanma'), text: tx('Parti numarası, son kullanma tarihi ve geri çağırma.') },
    ],
  },
  {
    group: tx('Hareket ve tüketim'),
    items: [
      { to: STOCK_PATHS.movements, title: tx('Stok hareketleri'), text: tx('Her giriş ve çıkış; türe, tarihe ve depoya göre süzülür.') },
      { to: STOCK2_PATHS.consumption, title: tx('Hareket türüne göre tüketim'), text: tx('Açılıştan kapanışa her hareket türü ayrı sütunda.') },
      { to: `${STOCK2_PATHS.consumption}?gorunum=kullanim`, title: tx('Dönem dönem kullanım'), text: tx('Satış, zayi ve sayım farkı günlük, haftalık ya da aylık.') },
      { to: STOCK2_PATHS.transfers, title: tx('Depo transferleri'), text: tx('Depolar arası gönderilen, yolda olan ve teslim alınan ürünler.') },
    ],
  },
  {
    group: tx('Sayım ve zayi'),
    items: [
      { to: STOCK2_PATHS.counts, title: tx('Sayımlar ve farkları'), text: tx('Sayılan ile beklenen miktar, fark tutarı ve hata oranı.') },
      { to: STOCK2_PATHS.countCheck, title: tx('Sayım kontrolü'), text: tx('Bir günün bütün depo sayımları: önceki sayım, aradaki tüketim ve fark.') },
      { to: STOCK_PATHS.wastes, title: tx('Zayi raporu'), text: tx('Nedene, ürüne ya da güne göre zayi ve maliyeti.') },
    ],
  },
  {
    group: tx('Satın alma'),
    items: [
      { to: `${PURCHASING_PATH}?sekme=yillik`, title: tx('Yıllık alış özeti'), text: tx('Tedarikçiye ve ürün grubuna göre 12 aylık alış.') },
      { to: `${PURCHASING_PATH}?sekme=tedarikciler`, title: tx('Tedarikçi karnesi'), text: tx('Zamanında teslim, eksik teslim ve fiyat istikrarı.') },
      { to: `${PURCHASING_PATH}?sekme=fiyatlar&gorunum=karsilastir`, title: tx('Tedarikçi fiyat karşılaştırması'), text: tx('Aynı ürünün tedarikçilerdeki fiyatları yan yana.') },
      { to: STOCK_PATHS.entries, title: tx('Stok girişleri'), text: tx('Tedarikçiye, depoya ve tarihe göre mal kabuller.') },
    ],
  },
  {
    group: tx('Maliyet ve üretim'),
    items: [
      { to: STOCK2_PATHS.costs, title: tx('Birim maliyetler'), text: tx('Ürün ve reçete maliyeti, satış fiyatı ve kâr payı.') },
      { to: `${STOCK2_PATHS.costs}?artis=1`, title: tx('Maliyeti artan ürünler'), text: tx('Alış fiyatı belirgin yükselen ürünler.') },
      { to: `${PRODUCTION_PATH}?sekme=parcalama&gorunum=verim`, title: tx('Parçalama verimi'), text: tx('Ana üründen çıkan parçalar ve fire oranı.') },
    ],
  },
];

export default function StockReportsPage() {
  const access = useAccess();
  const [q, setQ] = useState('');
  const words = searchKey(q).split(' ').filter(Boolean);
  const branches = hasBranches(access.data);
  const groups = STOCK_REPORTS.map((g) => ({
    group: t(g.group),
    items: g.items.filter((r) => {
      if (r.branches && !branches) return false;
      const key = searchKey(`${t(g.group)} ${t(r.title)} ${t(r.text)}`);
      return words.every((w) => key.includes(w));
    }),
  })).filter((g) => g.items.length);
  return (
    <Box>
      <PageHeader title={t('Stok raporları')} subtitle={t('Satın alma, stok, sayım ve maliyet raporlarının hepsi tek listede.')} />
      <TextField
        data-tour="stok-rapor-ara"
        size="small"
        type="search"
        placeholder={t('Rapor ara')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        sx={{ mb: 3, width: { xs: '100%', sm: 320 } }}
        slotProps={{ htmlInput: { 'aria-label': t('Rapor ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
      />
      {!groups.length && <EmptyState title={t('Bu aramaya uyan rapor yok')} text={t('Başka bir sözcük deneyin ya da aramayı temizleyin.')} />}
      <Stack spacing={3.5} data-tour="stok-rapor-liste">
        {groups.map((g) => (
          <Box key={g.group} component="section" aria-label={g.group}>
            <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mb: 1.25 }}>{g.group}</Typography>
            <Box sx={reportGrid}>
              {g.items.map((r) => <ReportCardLink key={r.to} to={r.to} title={t(r.title)} description={t(r.text)} />)}
            </Box>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
