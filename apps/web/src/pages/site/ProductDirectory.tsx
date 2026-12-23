import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import TeamIcon from '@mui/icons-material/GroupsOutlined';
import DiningIcon from '@mui/icons-material/LocalDiningOutlined';
import SalesIcon from '@mui/icons-material/PointOfSaleOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import StoreIcon from '@mui/icons-material/StorefrontOutlined';
import StockIcon from '@mui/icons-material/WarehouseOutlined';
import { Box, Button, Container, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import { publicSite } from '../../config';
import { lightTokens } from '../../design/tokens';

interface Category {
  name: string;
  icon: typeof StoreIcon;
  // Her kategorinin ilk örneği başlangıçta görünür.
  items: { title: string; text: string }[];
}

const categories: Category[] = [
  {
    name: 'Servis ve mutfak',
    icon: DiningIcon,
    items: [
      {
        title: 'Masa ve adisyon',
        text: 'Salon krokisinden masayı seçin, siparişi açın. Hesap istendiğinde adisyonu kişi sayısına göre bölün ve her ödemeyi ayrı kaydedin.',
      },
      {
        title: 'Menü ve ürün seçenekleri',
        text: 'Kahve siparişinde önce boy, sonra süt seçimini sorun. Zorunlu seçenekleri belirleyin, sık kullanılan notları tek dokunuşla ekleyin.',
      },
      {
        title: 'Mutfak ekranı',
        text: 'Sipariş notuyla her ürüne ait notu ayrı görün. Sıradaki işleri ve geciken siparişleri takip edin, hazırlanan ürünleri tek tek veya topluca hazır işaretleyin.',
      },
      {
        title: 'İkram ve iptal yetkileri',
        text: 'Kasiyerin uygulayabileceği indirim sınırını belirleyin. İkram, iptal ve fiyat değişikliği için hangi durumlarda yönetici onayı gerektiğini seçin.',
      },
    ],
  },
  {
    name: 'Satış ve müşteri',
    icon: SalesIcon,
    items: [
      {
        title: 'Her kasadan satış',
        text: 'CSV veya Excel dosyanızdaki sütunları bir kez eşleyin. Aynı fişi yeniden yükleseniz bile ciroya yalnızca bir kez eklenir.',
      },
      {
        title: 'Ciro hedefleri ve uyarılar',
        text: 'Şube bazında ciro hedefi koyun. Gün içinde hedefin gerisinde kalan şubeler için bildirim alın, mesai dışında sessiz saatleri kullanın.',
      },
      {
        title: 'Promosyon ve kuponlar',
        text: 'Öğleden sonra belirli ürünlerde geçerli bir indirim tanımlayın. İndirimin kasada otomatik mi yoksa kupon koduyla mı uygulanacağını seçin.',
      },
      {
        title: 'Müşteri sadakati',
        text: 'İşletmeniz için damga kartı, para puan veya yüzde indirim programı seçin. Üyenin birikimini ve geçmiş hareketlerini inceleyin.',
      },
    ],
  },
  {
    name: 'Personel',
    icon: TeamIcon,
    items: [
      {
        title: 'Vardiya ve izin planı',
        text: 'Ekibiniz haftalık planı telefondan görsün. İzin taleplerini inceleyin, boş kalan vardiyayı başvuruya açın. Seçtiğiniz kişi plana otomatik eklenir.',
      },
      {
        title: 'Giriş, çıkış ve puantaj',
        text: 'Personel telefondan konumla giriş ve çıkış yapsın. Vardiya süresine göre mola hakkı tanımlayın, ay sonunda eksik çıkışları ve devamsızlıkları kontrol edin.',
      },
      {
        title: 'Vardiya değişimi',
        text: 'Saat değişikliği, takas ve devir taleplerini değerlendirin. İki farklı şubeyi ilgilendiren değişiklikler her iki şubenin onayıyla plana yansır.',
      },
      {
        title: 'Prim ve tahmini maaş',
        text: 'Kademeli satış primi belirleyin, çalışanlar ilerlemelerini telefondan izlesin. Aylık ücret tahminini puantaj ve onaylı fazla mesaiyle birlikte inceleyin.',
      },
    ],
  },
  {
    name: 'Stok',
    icon: StockIcon,
    items: [
      {
        title: 'Reçete ve maliyet',
        text: 'Bir latte için gereken kahve ve süt miktarını girin. Satıştan stok düşümünü açtığınızda her fişte bu miktarlar stoktan düşer. Reçetesi eksik ürünleri ayrı görün.',
      },
      {
        title: 'Envanter sayımı',
        text: 'Depoda ürünün barkodunu veya stok kodunu okutun. Her okutma sayıma bir adet ekler. Sayımı onayladığınızda fark stok kaydına işlenir.',
      },
      {
        title: 'Depolar arası transfer',
        text: 'Merkez depodan şubeye gönderdiğiniz ürünleri kaydedin. Çıkışla karşı depodaki girişi aynı transfer belgesinden takip edin.',
      },
      {
        title: 'Fire ve kritik stok',
        text: 'Zayi olan ürünleri kayda alın. Depo hareketlerinden giriş ve çıkışları inceleyin, stok kritik seviyeye indiğinde bildirim alın.',
      },
    ],
  },
  {
    name: 'Finans',
    icon: WalletIcon,
    items: [
      {
        title: 'Gün sonu ve kasa kapanışı',
        text: 'Kasiyer gün sonunda kasayı sayıp ödeme tutarlarını girer. Yönetici kapanışı onaylamadan önce bu tutarları satış kayıtlarıyla karşılaştırır.',
      },
      {
        title: 'Gider ve sabit maliyetler',
        text: 'Kira ve abonelik gibi tekrarlanan giderleri bir kez tanımlayın. Vadesi gelen ödemeleri takip edin, ödediklerinizi işaretleyin.',
      },
      {
        title: 'Fatura ve cari hesap',
        text: 'Gelir ve gider faturalarını, ödeme ve tahsilatları kaydedin. Onayladığınız belgelerin bakiyeyi nasıl değiştirdiğini cari ekstrede inceleyin.',
      },
      {
        title: 'Personel maliyeti',
        text: 'Ücret ve giriş çıkış kayıtlarından haftalık maliyeti kişi ve şube bazında görün. Maliyetin ciroya oranını ve planlanandan fazla çalışanları kontrol edin.',
      },
    ],
  },
  {
    name: 'Şube yönetimi',
    icon: StoreIcon,
    items: [
      {
        title: 'Birden çok işletme ve şube',
        text: 'Aynı hesapta şubelerin günlük cirolarını karşılaştırın. Bir şubeyi seçip dünkü satışlara ve geçen haftanın aynı gününe bakın.',
      },
      {
        title: 'Görevler ve denetimler',
        text: 'Açılış ve kapanış için tekrar kullanılabilen kontrol listeleri hazırlayın. Denetim raporunda şubelerin puanlarını ve en sık aksayan maddeleri karşılaştırın.',
      },
      {
        title: 'Duyurular ve belge onayı',
        text: 'Yalnızca bugünkü vardiyaya duyuru gönderin, okumayanlara hatırlatın. Talimat değiştiğinde hangi çalışanın hangi sürümü ne zaman onayladığını görün.',
      },
      {
        title: 'Roller ve işlem geçmişi',
        text: 'Şube müdürünün hangi raporlara ve ücret bilgilerine erişeceğini belirleyin. İşlem kaydından kimin neyi ne zaman değiştirdiğini kontrol edin.',
      },
    ],
  },
];

const featured = 'Öne çıkanlar';
const all = 'Tümü';
const filters = [featured, ...categories.map(({ name }) => name), all];

function normalize(value: string) {
  return value.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ı', 'i');
}

export function ProductDirectory() {
  const { pathname, hash, key } = useLocation();
  const showAll = pathname === '/ozellikler' || hash === '#ozellikler';
  const [category, setCategory] = useState(showAll ? all : featured);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (showAll || hash === '#urunler' || pathname === '/urunler') {
      setCategory(showAll ? all : featured);
      setQuery('');
    }
  }, [hash, key, pathname, showAll]);

  const terms = normalize(query.trim()).split(/\s+/);
  const results = categories.flatMap(({ name, icon, items }) => {
    if (category !== all && category !== featured && category !== name) return [];
    const selection = category === featured ? items.slice(0, 1) : items;
    return selection.filter(({ title, text }) => {
      const value = normalize([name, title, text].join(' '));
      return terms.every((word) => value.includes(word));
    }).map((item) => ({ ...item, name, icon }));
  });

  return (
    <Box component="section" id="urunler" aria-labelledby="urunler-baslik" sx={{ scrollMarginTop: 108 }}>
      <Container id="ozellikler" maxWidth="lg" sx={{ py: { xs: 6, md: 10 }, scrollMarginTop: 108 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={3} alignItems={{ md: 'end' }}>
          <Box>
            <Typography variant="h2" id="urunler-baslik" sx={{ fontSize: { xs: 36, md: 52 }, letterSpacing: '-.04em' }}>
              İşletmenizde neler yapabilirsiniz?
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 1.5, fontSize: { md: 18 } }}>
              Bir iş alanı seçin veya tüm özellikler içinde arayın.
            </Typography>
          </Box>
          <TextField
            type="search"
            placeholder="Vardiya, reçete, fatura…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCategory(all);
            }}
            slotProps={{
              htmlInput: { 'aria-label': 'Tüm özelliklerde ara' },
              input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> },
            }}
            sx={{ flexShrink: 0, width: { md: 290 }, '& .MuiOutlinedInput-root': { borderRadius: '24px' } }}
          />
        </Stack>
        <Stack direction="row" gap={1} flexWrap="wrap" role="group" aria-label="İş alanı" sx={{ my: { xs: 3, md: 4 } }}>
          {filters.map((name) => (
            <Button
              key={name}
              aria-pressed={name === category}
              variant={name === category ? 'contained' : 'outlined'}
              onClick={() => { setCategory(name); setQuery(''); }}
              sx={{ borderRadius: 99, minHeight: 42, px: { xs: 1.5, md: 2 } }}
            >
              {name}
            </Button>
          ))}
        </Stack>
        {query.trim() && (
          <Typography role="status" color="text.secondary" sx={{ mb: 2 }}>
            {results.length ? results.length + ' özellik bulundu.' : 'Eşleşen özellik bulunamadı. Başka bir kelime deneyin.'}
          </Typography>
        )}
        {!results.length && <Button onClick={() => setQuery('')}>Aramayı temizle</Button>}
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: {
          xs: '1fr', sm: 'repeat(2, 1fr)', md: results.length === 4 ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)',
        } }}>
          {results.map(({ title, text, name, icon: Icon }) => (
            <Box component="article" key={title} sx={{ bgcolor: 'background.default', borderRadius: '24px', p: { xs: 3, md: 3.5 } }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ color: 'primary.main', mb: 2.5 }}>
                <Box sx={{ display: 'grid', placeItems: 'center', bgcolor: lightTokens.accentSoft,
                  color: lightTokens.accent, width: 40, height: 40, borderRadius: '14px' }}>
                  <Icon />
                </Box>
                <Typography variant="body2" fontWeight={600}>{name}</Typography>
              </Stack>
              <Typography component="h3" variant="h6" sx={{ fontSize: 22, letterSpacing: '-.02em', mb: 1 }}>
                {title}
              </Typography>
              <Typography color="text.secondary" sx={{ lineHeight: 1.65 }}>{text}</Typography>
            </Box>
          ))}
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems="center" justifyContent="center" gap={1} sx={{ mt: 3 }}>
          <Typography color="text.secondary" textAlign="center">Bazı özellikler ek modüllerle açılır.</Typography>
          <Button component={RouterLink} to="/ek-moduller" endIcon={<ArrowIcon />}>
            {publicSite.showPrices ? 'Modül fiyatlarını inceleyin' : 'Modülleri inceleyin'}
          </Button>
        </Stack>
      </Container>
    </Box>
  );
}
