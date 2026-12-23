import { t, tx } from '../../../i18n';
import type { QrProduct } from './types';

const DAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];

/** qr2: ürünün QR menüde sipariş edilebildiği saat aralığı ve günler (şube saatiyle). */
export function ProductHours({ row, update, name }: { row: QrProduct; update: (row: QrProduct) => void; name: string }) {
  const timed = !!row.from || !!row.to;
  const half = !!row.from !== !!row.to || (!!row.from && row.from === row.to);
  const set = (patch: Partial<QrProduct>) => {
    const next = { ...row, ...patch };
    // Boş alan gönderilmez; sunucu yalnız SS:DD kabul eder.
    if (!next.from) delete next.from;
    if (!next.to) delete next.to;
    if (!next.days?.length) delete next.days;
    update(next);
  };
  return <details className="stack">
    <summary>{t('Görünme saati')} · {timed && !half ? row.from + '–' + row.to : t('her saat')}{row.days?.length ? ' · ' + row.days.map(d => t(DAYS[d - 1])).join(', ') : ''}</summary>
    <div className="grid">
      <label>{t('Başlangıç')}<input type="time" aria-label={t('{ad} başlangıç saati', { ad: name })} value={row.from ?? ''} onChange={e => set({ from: e.target.value })} /></label>
      <label>{t('Bitiş')}<input type="time" aria-label={t('{ad} bitiş saati', { ad: name })} value={row.to ?? ''} onChange={e => set({ to: e.target.value })} /></label>
    </div>
    <fieldset><legend>{t('Günler (boşsa her gün)')}</legend>
      <div className="row" style={{ flexWrap: 'wrap' }}>{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={!!row.days?.includes(i + 1)}
        onChange={e => set({ days: e.target.checked ? [...(row.days ?? []), i + 1].sort() : (row.days ?? []).filter(x => x !== i + 1) })} />{t(d)}</label>)}</div>
    </fieldset>
    {half ? <small role="alert">{t('Başlangıç ve bitiş saatini birlikte ve farklı girin; yoksa saat kısıtı uygulanmaz.')}</small>
      : <small>{t('Aralık dışında ürün misafire “şu saatlerde” notuyla görünür ve sipariş sunucuda reddedilir. 22:00–02:00 gibi gece aralığı olur.')}</small>}
    {timed && <button type="button" onClick={() => set({ from: '', to: '' })}>{t('Saati temizle')}</button>}
  </details>;
}
