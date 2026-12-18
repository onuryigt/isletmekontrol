import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import CodeRounded from '@mui/icons-material/CodeRounded';
import ContactPhoneOutlined from '@mui/icons-material/ContactPhoneOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import PhoneInTalkOutlined from '@mui/icons-material/PhoneInTalkOutlined';
import QrCodeRounded from '@mui/icons-material/QrCodeRounded';
import TableChartOutlined from '@mui/icons-material/TableChartOutlined';
import {
  Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Typography,
} from '@mui/material';
import { blue, deepOrange, green, indigo, orange, pink, purple, teal } from '@mui/material/colors';
import { useState, type ReactNode } from 'react';

import { Section } from './SiteLayout';

const filters = ['Tümü', 'Paket servis', 'Telefon ve menü', 'Kasa', 'Veri aktarımı'] as const;
type Filter = typeof filters[number];
const statuses = {
  available: { label: 'Kullanılabilir', color: 'ds.good', bg: 'ds.goodSoft' },
  pilot: { label: 'Pilot', color: 'ds.warn', bg: 'ds.warnSoft' },
  applied: { label: 'Başvuru yapıldı', color: 'ds.warn', bg: 'ds.warnSoft' },
  test: { label: 'Yerel test', color: 'text.secondary', bg: 'background.default' },
};

type Integration = {
  category: Exclude<Filter, 'Tümü'>;
  name: string;
  mark: ReactNode;
  color: string;
  status: keyof typeof statuses;
  summary: string;
  detail: string;
};

const integrations: Integration[] = [
  {
    category: 'Paket servis', name: 'Yemeksepeti', mark: 'ys', color: pink[600], status: 'applied',
    summary: 'Bağlantı için başvurduk. Canlı sipariş alımı kapalı.',
    detail: 'Restoran siparişlerini kasadan kabul veya reddetmek için Yemeksepeti onayı ve yetkili ortamda test gerekiyor.',
  },
  {
    category: 'Paket servis', name: 'Getir Yemek', mark: 'g', color: purple[700], status: 'test',
    summary: 'Örnek siparişlerle test edildi. Canlı bağlantı yok.',
    detail: 'Siparişlerin doğru şubeye ulaşmasını doğrulamak için test mağazası ve Getir kanal eşlemesi gerekiyor.',
  },
  {
    category: 'Paket servis', name: 'Trendyol Yemek', mark: 'ty', color: deepOrange[700], status: 'test',
    summary: 'Örnek siparişlerle test edildi. Canlı bağlantı yok.',
    detail: 'Sipariş ve durum değişikliklerini Trendyol ortamında doğrulamak için ayrı bir test hesabı ve ağ erişim izni gerekiyor.',
  },
  {
    category: 'Paket servis', name: 'Migros Yemek', mark: 'M', color: orange[900], status: 'test',
    summary: 'Örnek siparişlerle test edildi. Canlı bağlantı yok.',
    detail: 'Sipariş akışını doğrulamak için Migros temsilcisinden test restoranı bilgileri ve onay koşulları alınmalı.',
  },
  {
    category: 'Telefon ve menü', name: 'Android Caller ID', mark: <PhoneInTalkOutlined />, color: green[800], status: 'pilot',
    summary: 'Telefon çaldığında arayan müşteriyi kasada bulun.',
    detail: 'Telefonla sipariş özelliğini açın. Uyumlu Android telefonda arama izinlerini verip cihazı şubenizle eşleyin.',
  },
  {
    category: 'Telefon ve menü', name: 'QR menü', mark: <QrCodeRounded />, color: teal[900], status: 'available',
    summary: 'Misafirleriniz ürünleri ve fiyatları telefondan görsün.',
    detail: 'Şubenizin kataloğunda menüye ekleyeceğiniz ürünleri görünür yapın. Müşterileriniz QR kodu okutarak menüyü açabilir.',
  },
  {
    category: 'Kasa', name: 'GoPOS', mark: 'Go', color: blue[800], status: 'pilot',
    summary: 'Geçmiş satışları aktarın ve gün sonu toplamlarını karşılaştırın.',
    detail: 'GoPOS şube anahtarı ve mağaza kimliğiyle kapanmış bir günü önizleyin. Aktarım sonrasında tutarları gün sonu raporuyla kontrol edin.',
  },
  {
    category: 'Kasa', name: 'Kardo POS', mark: 'K', color: indigo[600], status: 'pilot',
    summary: 'Kasa satışlarını belirlediğiniz aralıklarla alın.',
    detail: 'Kardo API paketi ve şube bağlantı bilgileri gerekir. Her sorgu Kardo kredisi harcayabilir.',
  },
  {
    category: 'Kasa', name: 'Yerel kasa', mark: <FolderOpenOutlined />, color: indigo[800], status: 'available',
    summary: 'Kasanın kaydettiği satış dosyalarını şubeye gönderin.',
    detail: 'Kasa bilgisayarına aktarım uygulamasını kurup şube anahtarını tanımlayın. Kasanın uyumlu biçimde dosya kaydettiği klasörü seçin.',
  },
  {
    category: 'Veri aktarımı', name: 'Excel ve CSV', mark: <TableChartOutlined />, color: green[800], status: 'available',
    summary: 'Ürün fiyatlarını ve KDV oranlarını toplu güncelleyin.',
    detail: 'Katalogdan fiyat listesini indirin. Kimlik sütununu koruyarak fiyatları düzenleyin ve dosyayı yükleyip değişiklikleri kontrol edin.',
  },
  {
    category: 'Veri aktarımı', name: 'GoPOS müşterileri', mark: <ContactPhoneOutlined />, color: blue[800], status: 'pilot',
    summary: 'Müşteri ve adres kayıtlarını dosyadan içe aktarın.',
    detail: 'Yetkili olduğunuz müşteri dosyasında ad ve cep telefonu alanlarını kontrol edin. Önizlemeyi onayladığınızda yalnızca yeni kayıtlar eklenir.',
  },
  {
    category: 'Veri aktarımı', name: 'Veri API’si', mark: <CodeRounded />, color: teal[800], status: 'available',
    summary: 'Kendi yazılımınızdan şube ve satış verilerine erişin.',
    detail: 'Veri API’si modülünde erişim anahtarına şube, süre ve işlem sınırları tanımlayın. Satış ve stok verileri için ilgili modülleri açın.',
  },
];

function Status({ status }: Pick<Integration, 'status'>) {
  const { label, color, bg } = statuses[status];
  return (
    <Box component="span" sx={{ bgcolor: bg, color, borderRadius: 10, px: 1.25, py: 0.5, fontSize: 12, fontWeight: 600 }}>
      {label}
    </Box>
  );
}

export function IntegrationGallery() {
  const [filter, setFilter] = useState<Filter>('Tümü');
  const [selected, setSelected] = useState<Integration | null>(null);
  const visible = integrations.filter((item) => filter === 'Tümü' || item.category === filter);

  return (
    <Section id="entegrasyonlar" title="Entegrasyonlar" tinted
      subtitle="Kullandığınız kasayı, sipariş kanalını veya dosya biçimini seçin. Bağlantı durumunu ve kurulum koşullarını inceleyin.">
      <Box role="group" aria-label="Entegrasyon kategorileri"
        sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 1, mb: 3 }}>
        {filters.map((label) => (
          <Button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}
            variant={filter === label ? 'contained' : 'text'}
            sx={{ borderRadius: 10, ...(filter !== label && { bgcolor: 'background.paper', color: 'text.secondary' }) }}>
            {label}
          </Button>
        ))}
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        {visible.map((item) => (
          <ButtonBase key={item.name} onClick={() => setSelected(item)} aria-haspopup="dialog"
            sx={{
              p: 2.5, border: 1, borderColor: 'divider', bgcolor: 'background.paper', borderRadius: 3,
              textAlign: 'left', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start',
              '&:hover, &:focus-visible': { borderColor: 'primary.main', '& .MuiSvgIcon-root:last-child': { opacity: 1 } },
            }}>
            <Box component="span" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
              <Box component="span" aria-hidden sx={{
                width: 44, height: 44, display: 'grid', placeItems: 'center', borderRadius: 1.75,
                bgcolor: item.color, color: 'common.white', fontWeight: 800, letterSpacing: '-.06em', fontSize: 23,
              }}>{item.mark}</Box>
              <Status status={item.status} />
            </Box>
            <Typography component="span" variant="h6" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 19 }}>
              {item.name}
              <ArrowForwardRounded sx={{ fontSize: 18, color: 'primary.main', opacity: 0.7 }} />
            </Typography>
            <Typography component="span" color="text.secondary" sx={{ mt: 0.75 }}>{item.summary}</Typography>
          </ButtonBase>
        ))}
      </Box>
      <Dialog open={!!selected} onClose={() => setSelected(null)} aria-labelledby="entegrasyon-adi" maxWidth="xs" fullWidth>
        {selected && <>
          <DialogTitle id="entegrasyon-adi">{selected.name}</DialogTitle>
          <DialogContent>
            <Status status={selected.status} />
            <Typography sx={{ mt: 2 }}>{selected.summary}</Typography>
            <Typography color="text.secondary" sx={{ mt: 1 }}>{selected.detail}</Typography>
          </DialogContent>
          <DialogActions><Button onClick={() => setSelected(null)}>Kapat</Button></DialogActions>
        </>}
      </Dialog>
    </Section>
  );
}
