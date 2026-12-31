import { useState } from 'react';

import { t } from '../../../i18n';
import { useRead } from './shared';
import type { Client } from './types';

type Stage = 'ACCEPT' | 'KITCHEN' | 'WAIT' | 'ROAD';
export interface Delays {
  packages: number; skipped: number; usual: number | null; slow: { count: number; minutes: number; from: number } | null;
  stages: { key: Stage; usual: number; slow: number }[]; main: Stage | null;
  hours: { from: number; to: number; count: number } | null; zone: { name: string; count: number } | null;
}

const stage = (key: Stage) => ({ ACCEPT: t('Onay bekleme'), KITCHEN: t('Hazırlama'), WAIT: t('Kurye bekleme'), ROAD: t('Yolda geçen süre') })[key];
const hint = (key: Stage) => ({
  ACCEPT: t('Siparişler onaylanmadan bekliyor. Uyarıyı duyacak birini belirleyin; platform siparişlerinde otomatik kabulü açabilirsiniz.'),
  KITCHEN: t('Paketler mutfakta bekliyor. Yoğun saatlerde hazırlama süresini uzun verin ya da paket için ayrı biri çalışsın.'),
  WAIT: t('Paket hazır ama götürecek kurye yok. Yoğun saatlere bir kurye daha yazmayı düşünün.'),
  ROAD: t('Süre yolda geçiyor. Uzak bölgeleri ayrı kuryeye verin ya da o bölgede daha uzun süre söyleyin.'),
})[key];
const hour = (n: number) => String(n).padStart(2, '0') + '.00';

/** Kurye raporundaki aralık ve kuryeyle en uzun süren paketlerin nerede beklediği. İstenince okunur. */
export function DeliveryDelays({ api, query }: { api: Client; query: string }) {
  const [open, setOpen] = useState(false);
  const { data, error, refresh } = useRead<Delays>(api, open ? `/courier-deliveries/delays?${query}` : null);
  return <section className="card stack" aria-labelledby="delays-heading"><h3 id="delays-heading">{t('Paketler nerede bekliyor?')}</h3>
    {!open && <><p className="hint">{t('En uzun süren paketlerde fazladan sürenin mutfakta mı, kurye beklerken mi yoksa yolda mı geçtiğini gösterir.')}</p>
      <div><button type="button" onClick={() => setOpen(true)}>{t('Göster')}</button></div></>}
    {error && <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{t('Yeniden dene')}</button></p>}
    {open && !data && !error && <p role="status">{t('Yükleniyor…')}</p>}
    {data && !data.slow && <p>{data.packages + data.skipped >= 20 ? t('Bu aralıktaki {n} pakette onay, hazır ya da yola çıktı adımı eksik. Süreleri görmek için bu düğmelere paket ilerledikçe basılmalı.', { n: data.skipped }) : t('Karşılaştırmak için en az 20 paket gerekir, bu aralıkta {n} paket var. Daha geniş bir aralık seçin.', { n: data.packages })}</p>}
    {data?.slow && <>
      <p><strong>{data.main
        ? t('En uzun süren {n} paket genelde {slow} dakikada gitti, ötekiler {usual} dakikada. Fark en çok şurada: {stage}.', { n: data.slow.count, slow: data.slow.minutes, usual: data.usual ?? 0, stage: stage(data.main) })
        : t('Belirgin bir gecikme yok: en uzun süren {n} paket genelde {slow} dakikada, ötekiler {usual} dakikada gitti.', { n: data.slow.count, slow: data.slow.minutes, usual: data.usual ?? 0 })}</strong></p>
      {data.main && <p>{hint(data.main)}</p>}
      {data.hours && <p>{t('Bunların {count} tanesi {from} ile {to} arasında sipariş edildi.', { count: data.hours.count, from: hour(data.hours.from), to: hour(data.hours.to) })}</p>}
      {data.zone && <p>{t('{count} tanesi {zone} bölgesine gitti.', { count: data.zone.count, zone: data.zone.name })}</p>}
      <div className="scroll" role="region" aria-label={t('Aşama süreleri')} tabIndex={0}><table aria-label={t('Aşama süreleri')}>
        <thead><tr><th>{t('Aşama')}</th><th>{t('Öteki paketler')}</th><th>{t('En uzun sürenler')}</th></tr></thead>
        <tbody>{data.stages.map((s) => <tr key={s.key}><td>{stage(s.key)}</td><td>{t('{n} dk', { n: s.usual })}</td><td>{s.key === data.main ? <strong>{t('{n} dk', { n: s.slow })}</strong> : t('{n} dk', { n: s.slow })}</td></tr>)}</tbody>
      </table></div>
    </>}
    {data && <small>{t('Süreler düğmelere basılan ana göre hesaplanır. İleri saatli siparişler sayılmaz.')}{!!data.slow && data.skipped > 0 && ' ' + t('Adımı eksik {n} paket hesaba girmedi.', { n: data.skipped })}</small>}
  </section>;
}
