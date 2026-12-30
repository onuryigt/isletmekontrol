# Tartının bağlantı noktası panelden

Yazdırma köprüsünün (kasa ajanı) kurulu olduğu bilgisayara takılı seri ya da USB tartı panelden seçilir ve oradan denenir.

`GET /pos/bridges?branchId=` satırlarına eklenenler:

```json
{ "scale": { "port": "COM3", "baud": 9600, "dataBits": 8, "parity": "NONE", "stopBits": 1 },
  "capabilities": { "scale": true, "scaleSetup": true, "scalePorts": ["COM3"], "device": { "system": "win32 10.0 x64", "processor": "N100", "memoryMb": 8192 } } }
```

**Yetenek bayrakları:** satırda `scale` alanı yoksa sunucu, `capabilities.scaleSetup` yoksa köprü eskidir; seçim gösterilmez.

| İstek | Anlamı |
| --- | --- |
| `PUT /pos/bridges/:terminalId/scale` | `port` (boş için `null`), `baud`, `dataBits`, `parity`, `stopBits`. Yanıt `{ scale, applied, errorCode }`; `applied: false` ise köprü bağlanınca uygular. |
| `POST /pos/bridges/:terminalId/scale/read` | `{ ok, weightKg, stable, errorCode }`; satışa bir şey yazmaz. |
| `POST /pos/bridges/:terminalId/scale/scan` | Köprü takılı bağlantıları yeniden tarar, sonuç listede görünür. |

Hepsi `POS_MANAGE` ve şube kapsamı ister. Yalnız köprünün bildirdiği bağlantı noktası seçilebilir.

Köprü tarafı: ayar `hello` yanıtında `scale`, değişince `SCALE_SETUP` komutuyla gelir; tarama komutu `SCALE_PORTS`. Köprü ayarı saklar; panelde seçim yoksa kendi dosyasındaki `kopru.tarti` geçerlidir. 2 saniyeden eski okuma verilmez: kablo çıkınca eski ağırlık satışa girmez.

`errorCode`: `NO_BRIDGE` köprü bağlı değil, `UNSUPPORTED` tartı seçilmemiş, `OFFLINE` bağlantı açılamadı, `TIMEOUT` veri gelmiyor, `DRIVER_ERROR` gelen veri okunamadı.

Sınır: tartı ağırlığı sürekli göndermelidir; komut bekleyen tartı desteklenmez. Windows'un kendi kasa uygulaması tartı okumaz.
