# Yerel kasa ajanı

Kasa yazılımı satışları kendisi gönderemiyorsa, kasa bilgisayarında çalışan
küçük bir program (yerel kasa ajanı) kasanın dışa verdiği dosyaları okur ve
kasa bağlantısı uçlarına gönderir. Kod `apps/kasa-ajani` altındadır;
kullanıcıya dönük kurulum anlatımı `apps/kasa-ajani/README.md` içindedir.
Bu belge işletme ve geliştirme tarafını anlatır (52. aşama,
`docs/asama-52.md`).

## Nasıl çalışır

- Node 20 ile çalışır, hiçbir paket gerektirmez (ESM JavaScript). Tek
  dosyalık program olarak paketlenmez.
- Yapılandırma `kasa-ajani.json`: sunucu adresi, şubeye özel kasa anahtarı
  (`ikp_…`), şube ve kaynak, adaptör ve ayarları, zamanlama, kuyruk sınırı.
  Panelde **Kasa bağlantı merkezi > Yerel ajan > Ajan kur** üretir; anahtar
  yalnızca o anda indirilebilir.
- Döngü: dakikada bir kalp atışı (`POST /integrations/sales/heartbeat`),
  okuma, kuyruğa yazma, sırayla gönderme. Ağ hatası, `SOURCE_PAUSED`,
  anahtar, modül ya da hesap hatalarında kuyruk bekletilir ve sonra yeniden
  denenir; gönderime özgü ret (400) `hatali/` klasörüne nedeniyle taşınır.
- Ajan veriyi yalnızca okur; kasa yazılımının dosyalarını silmez (okunanlar
  `islenen/` altına taşınır ya da ayarla yerinde bırakılır).
- Panel tarafı: `pos_agents` tablosu (ajan kimliği, sürüm, bilgisayar, son
  sinyal, kuyruk, son hata), olaylar `sales_source_events` içinde. Ajan 30
  dakika sinyal vermezse yöneticilere bir kez "koptu" bildirimi gider.

## Paket

`GET /pos-hub/agents/package` ajan klasörünü (`node_modules`, `test`, veri ve
gizli dosyalar hariç) zip olarak verir; anahtar içermez. Sunucu klasörü
`KASA_AJANI_DIR` ortam değişkeninden, verilmezse API'nin yanındaki
`../kasa-ajani` klasöründen okur. Docker görüntüsü klasörü
`/app/apps/kasa-ajani` altına kopyalar (`deploy/api.Dockerfile`).

## Adaptörler

Arayüz `apps/kasa-ajani/src/adapters/index.js` içinde tanımlıdır:

- `name`, `describe()` (kalp atışıyla panele giden gizli olmayan ayarlar),
- `read(enqueue)`: yeni veriyi okur, her gönderimi
  `enqueue({ endpoint, body, kaynak, dryRun? })` ile kuyruğa koyar,
- `history(from, to, enqueue)`: tarih aralığının geçmiş verisi.

`endpoint` boşsa satış gönderimi (`/integrations/sales`), ya da
`price-changes`, `z-reports`, `rows` olur. `rows` ham tablo satırlarıdır;
sunucu kaynağın kayıtlı sütun eşlemesiyle okur.

Var olan adaptörler: `klasor` (JSON ya da CSV dışa verme klasörü) ve `ornek`
(örnek fiş; varsayılan olarak kuru deneme).

## Yeni bir kasa markası eklemek

1. `src/adapters/<marka>.js` içinde yukarıdaki arayüzü uygulayan bir
   `create…Adapter(cfg, state, deps)` yazın. Kasanın veritabanına
   bağlanılacaksa salt okuma yetkili bir kullanıcı kullanın; sürücü paketi
   eklemek ajanı bağımlılıklı yapar, bu yüzden önce kasanın dışa verme
   (CSV/JSON) imkanı olup olmadığına bakın.
2. Okunan veriyi kasa bağlantısı biçimine (`{ "sales": [...] }`) çevirin;
   fiş kimliği (`externalId`) kasadaki fiş numarası olmalı ki aynı fiş iki
   kez yazılmasın.
3. Son okunan noktayı `state` içinde tutun; yeniden başlatmada geri gitmesin.
4. `src/config.js` içinde adaptör adını `ADAPTERS` listesine ve ayarlarını
   `normalizeConfig` içine ekleyin; `src/adapters/index.js` seçicisine bağlayın.
5. `test/` altına `node --test` testi yazın (sahte panel sunucusu
   `test/agent.test.js` içinde hazır).
6. Panelde kurulum seçeneği için API'de `AGENT_ADAPTERS`
   (`apps/api/src/pos-hub/agent.dto.ts`) ve web'deki kurulum penceresine
   (`pages/panel/posAgent.tsx`) ekleyin.

## Test

```
cd apps/kasa-ajani && node --test
```
