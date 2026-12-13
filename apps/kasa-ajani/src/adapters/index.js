// Adaptör arayüzü:
//   name: string
//   describe(): gizli olmayan ayarlar (kalp atışında panele gider)
//   read(enqueue): yeni veriyi okur, her gönderimi enqueue({ endpoint, body, kaynak, dryRun? }) ile kuyruğa koyar
//   history(from, to, enqueue): tarih aralığındaki geçmiş veriyi kuyruğa koyar
//
// Yeni bir kasa markası için bu arayüzü uygulayan bir dosya eklenir. Marka
// veritabanına doğrudan bağlanan adaptör bu sürümde yoktur (docs/kasa-ajani.md).
import { createKlasorAdapter } from './klasor.js';
import { createOrnekAdapter } from './ornek.js';

export function createAdapter(cfg, state, deps = {}) {
  if (cfg.adaptor === 'klasor') return createKlasorAdapter(cfg, state, deps);
  if (cfg.adaptor === 'ornek') return createOrnekAdapter(cfg, state, deps);
  throw new Error(`Bilinmeyen adaptör: ${cfg.adaptor}`);
}
