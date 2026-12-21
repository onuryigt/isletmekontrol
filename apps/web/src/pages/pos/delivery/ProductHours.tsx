import type { QrProduct } from './types';

const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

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
    <summary>Görünme saati · {timed && !half ? row.from + '–' + row.to : 'her saat'}{row.days?.length ? ' · ' + row.days.map(d => DAYS[d - 1]).join(', ') : ''}</summary>
    <div className="grid">
      <label>Başlangıç<input type="time" aria-label={name + ' başlangıç saati'} value={row.from ?? ''} onChange={e => set({ from: e.target.value })} /></label>
      <label>Bitiş<input type="time" aria-label={name + ' bitiş saati'} value={row.to ?? ''} onChange={e => set({ to: e.target.value })} /></label>
    </div>
    <fieldset><legend>Günler (boşsa her gün)</legend>
      <div className="row" style={{ flexWrap: 'wrap' }}>{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={!!row.days?.includes(i + 1)}
        onChange={e => set({ days: e.target.checked ? [...(row.days ?? []), i + 1].sort() : (row.days ?? []).filter(x => x !== i + 1) })} />{d}</label>)}</div>
    </fieldset>
    {half ? <small role="alert">Başlangıç ve bitiş saatini birlikte ve farklı girin; yoksa saat kısıtı uygulanmaz.</small>
      : <small>Aralık dışında ürün misafire “şu saatlerde” notuyla görünür ve sipariş sunucuda reddedilir. 22:00–02:00 gibi gece aralığı olur.</small>}
    {timed && <button type="button" onClick={() => set({ from: '', to: '' })}>Saati temizle</button>}
  </details>;
}
