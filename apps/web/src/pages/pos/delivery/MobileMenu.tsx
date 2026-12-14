import { useEffect, useMemo, useRef, useState } from 'react';
import { createApi } from '../../../api/client';
import { errorText } from '../../../components/common';
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import type { OptionPick, SaleOptionGroup } from '../../../lib/pos';
import { newOpId } from '../posApi';
import { useRead } from './shared';
import type { Client, Line, Style } from './types';

type Group = Omit<SaleOptionGroup, 'options'> & { options: { id: string; active: boolean; name: string; priceDelta: number; isDefault: boolean }[] };
type Item = {
  id: string; name: string; names?: Record<string, string>; category?: string; description?: string; imageUrl?: string; calories?: number;
  allergens?: string; soldOut: boolean; price: number | null; discount: number; groups: Group[];
  slots: { id: string; name: string; components: { menuItemId: string; name: string; priceDelta: number; isDefault: boolean; groups: Group[] }[] }[]
};
export type Menu = { ticketToken?: string | null; name: string; table?: string; open: boolean; items: Item[]; style: Style };

function locationOf(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Cihaz konum bilgisi sağlayamıyor.'));
    navigator.geolocation.getCurrentPosition(p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => reject(new Error('Sipariş ve çağrı için konum izni verin.')), { timeout: 10000 });
  });
}
function Choices({ groups, prefix, show }: { groups: Group[]; prefix: string; show: boolean }) {
  const [chosen, set] = useState(() => groups.flatMap(g => g.options.filter(o => o.isDefault).map(o => o.id)));
  return <>{groups.filter(g => !g.showWhen?.length || g.showWhen.some(id => chosen.includes(id))).map(g => <fieldset className="card" key={g.id}>
    <legend>{g.name} · {g.minSelect}–{g.maxSelect ?? 'çok'}</legend>
    {g.options.filter(o => o.active).map(o => <label key={o.id}><input type="checkbox" name={prefix} value={o.id} checked={chosen.includes(o.id)}
      onChange={e => set(e.target.checked ? [...chosen.filter(id => g.maxSelect !== 1 || !g.options.some(x => x.id === id)), o.id] : chosen.filter(id => id !== o.id))} />
      {o.name} {show && o.priceDelta !== 0 && fmtMoney(o.priceDelta)}</label>)}
  </fieldset>)}</>;
}
function GuestForm({ item, send, busy }: { item: Item; send: (line: Line) => void; busy: boolean }) {
  const [selected, set] = useState(() => item.slots.flatMap(s => s.components.filter(c => c.isDefault).map(c => s.id + c.menuItemId)));
  return <form className="stack" onSubmit={e => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const picks = (key: string): OptionPick[] => f.getAll(key).map(id => ({ optionId: String(id) }));
    const components = item.slots.flatMap(s => s.components.filter(c => selected.includes(s.id + c.menuItemId)).map(c => ({
      slotId: s.id, menuItemId: c.menuItemId, options: picks(s.id + c.menuItemId),
    })));
    send({ menuItemId: item.id, quantity: Number(f.get('qty')), note: String(f.get('note')), options: picks('options'), components });
  }}>
    <Choices groups={item.groups} prefix="options" show={item.price !== null} />
    {item.slots.map(s => <fieldset className="card" key={s.id}><legend>{s.name}</legend>
      {s.components.map(c => {
        const key = s.id + c.menuItemId;
        return <div key={key}><label><input type="checkbox" checked={selected.includes(key)} onChange={e => set(e.target.checked ? [...selected, key] : selected.filter(v => v !== key))} />
          {c.name} {item.price !== null && !!c.priceDelta && fmtMoney(c.priceDelta)}</label>
          {selected.includes(key) && <Choices groups={c.groups} prefix={key} show={item.price !== null} />}</div>;
      })}
    </fieldset>)}
    <div className="grid"><label>Adet<input name="qty" type="number" min={1} max={100} defaultValue={1} required /></label>
      <label>Not<input name="note" maxLength={140} /></label></div>
    <button className="go" disabled={busy}>Garson onayına gönder</button>
  </form>;
}
export default function MobileMenu() {
  const api = useMemo<Client>(() => {
    const client = createApi({ getAccountId: () => null, getToken: () => null });
    const init = { account: false, headers: { 'x-menu-token': window.location.hash.slice(1) } };
    return { get: path => client.get('/pos/qr' + path, init), post: (path, body) => client.post('/pos/qr' + path, body, init) };
  }, []);
  const { data, error, refresh } = useRead<Menu>(api, '');
  if (!data) return <main className="p7 full"><h1>Menü</h1>{error ? <p role="alert">{error} <button onClick={refresh}>Yenile</button></p> : 'Yükleniyor…'}</main>;
  return <GuestMenu menu={data} api={api} />;
}
export function GuestMenu({ menu: m, api }: { menu: Menu; api: Client }) {
  const [session] = useState(newOpId);
  const [lang, setLang] = useState('tr');
  const [current, setCurrent] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const opened = useRef(false);
  const requestId = useRef('');
  const q = m.style;
  const langs = [...new Set(['tr', ...m.items.flatMap(i => Object.keys(i.names ?? {}))])];
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void api.post('/visit', { session }).catch(() => undefined);
  }, [session, api]);
  async function send(kind: string, line?: Line) {
    if (line && q.validateProductRequest && !confirm('Seçiminiz garson onayına gönderilsin mi?')) return;
    setBusy(true); setNotice('');
    try {
      const coords = q.gps ? await locationOf() : {};
      if (line) {
        if (!m.ticketToken) throw new Error('Garson masayı açtıktan sonra menüyü yenileyin.');
        requestId.current ||= newOpId();
        await api.post('/order', { session, ...coords, line, ticketToken: m.ticketToken, requestId: requestId.current });
        requestId.current = ''; setCurrent(''); setNotice('Siparişiniz garson onayı bekliyor.');
      } else {
        await api.post('/call', { session, ...coords, kind }); setNotice('İsteğiniz iletildi.');
      }
    } catch (e) { setNotice(errorText(e)); }
    finally { setBusy(false); }
  }
  return <main className={'p7 full ' + (q.theme === 'DARK' ? 'dark' : '')} style={{ borderTop: '6px solid ' + q.color }}>
    <div className="guest stack">
      {q.cover && <img className="cover" src={API_BASE + q.cover} alt="" />}
      <header className="row spread">{q.logo && <img alt="" src={API_BASE + q.logo} className="photo" />}
        <h1>{m.name} {m.table && '· ' + m.table}</h1>
        <select aria-label="Menü dili" value={lang} onChange={e => setLang(e.target.value)}>{langs.map(l => <option value={l} key={l}>{l.toUpperCase()}</option>)}</select>
      </header>
      {q.wifi && <details><summary>Wi-Fi</summary>{q.wifi}</details>}
      {q.calls && m.table && <nav>{[['WAITER', 'Garson çağır'], ['BILL', 'Hesap iste'], ['WATER', 'Su iste']].map(([k, t]) => <button key={k} disabled={busy} onClick={() => send(k)}>{t}</button>)}</nav>}
      {m.table && q.orders && !m.ticketToken && <p>Masada açık adisyon yok. <button onClick={() => window.location.reload()}>Yenile</button></p>}
      {!m.open && <p>Mutfak şu an kapalı.</p>}
      {notice && <p role="status" className="card" style={{ position: 'sticky', top: 4 }}>{notice}</p>}
      <input type="search" aria-label="Menüde ara" placeholder="Ürün veya kategori ara" value={search} onChange={e => setSearch(e.target.value)} />
      {m.items.map(i => {
        const name = i.names?.[lang] || i.name;
        if (!(name + ' ' + (i.category ?? '')).toLocaleLowerCase('tr').includes(search.toLocaleLowerCase('tr'))) return null;
        return <article className="card stack" key={i.id}>
          <div className="row spread">
            <div>{i.category && <small>{i.category}</small>}<h2 lang={lang}>{name}</h2>
              {i.price !== null && <span className="amount">{fmtMoney(i.price)} {i.discount > 0 && <small><s>{fmtMoney(i.price + i.discount)}</s></small>}</span>}
            </div>
            {i.imageUrl && <img loading="lazy" className="photo" src={API_BASE + i.imageUrl} alt="" />}
          </div>
          <p>{i.description} {i.calories != null && i.calories + ' kcal'}</p>
          {i.allergens && <strong>Alerjenler · {i.allergens}</strong>}
          <button aria-expanded={i.id === current} onClick={() => {
            if (current === i.id) return setCurrent('');
            setCurrent(i.id); requestId.current = '';
            void api.post('/visit', { session, itemId: i.id }).catch(() => undefined);
          }}>{i.soldOut ? 'Tükendi' : current === i.id ? 'Kapat' : name + ' · Ayrıntılar'}</button>
          {current === i.id && (m.open && m.table && m.ticketToken && q.orders && !i.soldOut ? <GuestForm item={i} busy={busy} send={line => send('ORDER', line)} /> : <p>{i.soldOut ? 'Ürün tükendi.' : i.description || name}</p>)}
        </article>;
      })}
      <footer className="row">{q.social && <a href={q.social} rel="noreferrer">Sosyal medya</a>}{q.reviews && <a href={q.reviews} rel="noreferrer">Google'da yorum yap</a>}</footer>
    </div>
  </main>;
}
