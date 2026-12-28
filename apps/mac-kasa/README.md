# Mac kasası ve Sanal Yazıcı

Apple Silicon için iki ayrı uygulama. İkisi de `.dmg` ile kurulur.

- **Roof POS** (`roofpos/`): satış ekranını ve paneli kendi penceresinde açar, şubenin yazıcı köprüsü olur. *Deneme işletmesi* bu Mac'te yerel sunucu ve veritabanı çalıştırır (`sunucu/baslat.mjs`, `sunucu/kapi.mjs`); *roofpos.com hesabım* `pos.` ve `app.roofpos.com` adreslerini açar.
- **Sanal Yazıcı** (`sanal-yazici/`): 127.0.0.1 üzerinde ağ fişi yazıcısı gibi dinler, her yazdırmada `~/Sanal Yazıcı/<ad>/` altına bir PDF yazar. Kasadan bağımsızdır; panelde sıradan Ethernet yazıcısı gibi eklenir.

## Yazıcı köprüsü

`sunucu/kopru.mjs`, kasa ajanının köprüsünü (`apps/kasa-ajani/src/yazdirma/kopru.js`) kullanır; kuyruk, onay ve çift fiş koruması oradadır. Kabuk terminal anahtarını sitenin kendi deposundan okur, sürece standart girdiyle verir, diske yazmaz. Panelde tanımlı ağ ve USB (CUPS adıyla, `lp -o raw`) yazıcıları bildirir, listeyi 15 saniyede bir yeniler.

## Derleme

Gerçek Mac gerekir; `.github/workflows/mac-kasa.yml` derler ve `sina/sina.sh` ile kurup dener. Sürüm `surum.json` içindedir.

## Sınırlar

- Apple Developer kimliğiyle imzalı ve onaylı (notarize) değildir; ilk açılışta Gizlilik ve Güvenlik'ten izin gerekir.
- Windows kasasındaki çevrimdışı yerel fiş, ana kasa rolü ve ÖKC yoktur.
- Kendini güncellemez.
