import { RegisterInput } from '../RegisterInput';
import { NoteKeyboard } from '../NoteKeyboard';
import { lineTotal } from '../../../lib/pos';
import { itemGroups, itemUnitPrice, optionSelectionFromPicks, setSelectionFromPicks, setUnitPrice } from '../../../lib/posOptions';
import { demoImagePosition, imageSrc } from '../CatalogPane';
import './order-entry.css';
import { useEffect, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import type { SaleItem, SalePackage } from '../../../lib/pos';
import { OptionDialog, type OptionDialogResult } from '../OptionDialog';
import { SetMenuDialog, type SetMenuDialogResult } from '../SetMenuDialog';
import { newOpId, type PosApi } from '../posApi';
import { AddressBook } from './AddressBook';
import { carriers, payments, type Board, type Line } from './types';

export function OrderForm({ api, b, phone, remote, done }: { remote: boolean; api: PosApi['delivery']; b: Board; phone: string; done: (id?: string) => void }) {
  const [query, setQuery] = useState('');
  const [op] = useState(newOpId);
  const [customer, setCustomer] = useState<{ id: string; name: string; addressId?: string; address?: string }>();
  const [type, setType] = useState('DELIVERY');
  const [platform, setPlatform] = useState(!remote && b.branch.phone ? '' : b.platforms.find(p => p.state === 'OPEN' && !carriers[p.platform])?.platform ?? '');
  const [courier, setCourier] = useState(platform ? 'PLATFORM' : 'OWN');
  const [pay, setPay] = useState('CASH');
  const [cart, setCart] = useState<Line[]>([]);
  const [pkg, setPkg] = useState<SalePackage>();
  const [item, setItem] = useState<SaleItem>();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const channel = platform || type;
  useEffect(() => {
    let current = true;
    setPkg(undefined); setItem(undefined);
    api.menu(channel).then(data => { if (current) setPkg(data); }, e => { if (current) setError(errorText(e)); });
    return () => { current = false; };
  }, [api, channel]);
  const groups = new Map(pkg?.optionGroups.map(g => [g.id, g]));
  const prices = cart.map(line => {
    const product = pkg?.items.find(i => i.id === line.menuItemId);
    if (!product || product.openPrice || product.soldOut) return null;
    const options = itemGroups(product, groups);
    const unit = product.kind === 'SET'
      ? setUnitPrice(product, setSelectionFromPicks(product, line.components, groups), groups)
      : itemUnitPrice(product, options, optionSelectionFromPicks(options, line.options));
    return lineTotal(unit, line.quantity);
  });
  const unavailable = prices.includes(null);
  const subtotal = prices.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const select = item && pkg ? {
    item, groups, mode: 'add' as const, notePresets: pkg.notePresets, onClose: () => setItem(undefined),
    onSubmit: (r: OptionDialogResult | SetMenuDialogResult) => {
      const lines = 'units' in r && r.units ? r.units.map(u => ({ ...u, menuItemId: item.id, quantity: 1 })) : [{ ...r, menuItemId: item.id }];
      setCart([...cart, ...lines]); setItem(undefined);
    }
  } : null;
  const active = b.platforms.filter(p => p.state === 'OPEN').map(p => p.platform);
  return <section className="stack card order-entry">
    <div className="row spread"><h2>Yeni sipariş</h2><button onClick={() => done()}>Vazgeç</button></div>
    <div className="dispatch-grid">
    <section className="dispatch-menu stack">
      <RegisterInput label="Ürün ara" type="search" aria-label="Ürün ara" placeholder="Ürün ara" value={query}
        autoComplete="off" enterKeyHint="search" onValue={setQuery}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
        }} />
      <div className="dispatch-products">
        {pkg?.items.filter(i => !i.openPrice && i.name.toLocaleLowerCase('tr-TR').includes(query.trim().toLocaleLowerCase('tr-TR'))).map(i => {
          const pos = !i.imageUrl && demoImagePosition(i.name);
          return <button key={i.id} type="button" disabled={i.soldOut} onClick={() => setItem(i)}>
            {i.imageUrl ? <img loading="lazy" alt="" src={imageSrc(i.imageUrl)} /> : pos ? <span className="dispatch-shot" style={{ backgroundPosition: pos }} /> : null}
            <span className="dispatch-name">{i.name}</span>
            <strong>{i.soldOut ? 'Tükendi' : fmtMoney(i.price)}</strong>
          </button>;
        })}
      </div>
      {!pkg && !error && <p>Fiyatlar yükleniyor…</p>}
      {pkg && !pkg.items.some(i => !i.openPrice && i.name.toLocaleLowerCase('tr-TR').includes(query.trim().toLocaleLowerCase('tr-TR'))) && <p role="status">Uygun ürün bulunamadı.</p>}
    </section>
    <div className="dispatch-side stack">
    <div className="order-entry__section stack"><div className="grid">
      <label>Kaynak<select value={platform} onChange={e => { setPlatform(e.target.value); setCourier(e.target.value ? 'PLATFORM' : 'OWN'); }}>
        {b.branch.phone && <option value="">Telefon</option>}
        {active.filter(p => !carriers[p]).map(p => <option key={p} value={p}>{b.labels[p]} · deneme</option>)}
      </select></label>
      <label>Teslim<select value={type} onChange={e => {
        setType(e.target.value);
        if (e.target.value === 'DELIVERY' && !customer?.addressId) setCustomer(undefined);
      }}><option value="DELIVERY">Paket</option><option value="TAKEAWAY">Gel-al</option></select></label>
      {type === 'DELIVERY' && <label>Kurye<select value={courier} onChange={e => setCourier(e.target.value)}>
        {['OWN', ...(platform ? ['PLATFORM'] : []), ...active.filter(p => carriers[p] && b.branch.assign)].map(p => <option value={p} key={p}>{carriers[p]}</option>)}
      </select></label>}
    </div></div>
    <div className="order-entry__section stack"><h3>Müşteri ve teslimat</h3>
    {customer ? <div className="order-entry__customer row spread"><div><strong>{customer.name}</strong><p>{type === 'DELIVERY' ? customer.address || 'Adres seçilmedi' : 'Gel-al'}</p></div><button onClick={() => setCustomer(undefined)}>Müşteri değiştir</button></div> :
      <AddressBook api={api} phone={phone} onPick={(c, a) => { setCustomer({ id: c.id, name: c.name, addressId: a?.id, address: a?.address }); setType(a ? 'DELIVERY' : 'TAKEAWAY'); }}
        onRepeat={c => { const last = c.last!; setCustomer({ id: c.id, name: c.name, addressId: last.addressId, address: c.addresses.find(a => a.id === last.addressId)?.address }); setType(last.ticket.orderType); setCart(last.items); setPay(last.paymentChannel); setNote(last.note); }} />}</div>
    <form className="stack" autoComplete="off" onSubmit={async e => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true);
      try {
        const result = await api.post<{ id: string; duplicate: boolean }>(platform ? '/pull' : '/orders', {
          clientOpId: op, orderType: type, items: cart, paymentChannel: pay, customerId: customer?.id,
          addressId: type === 'DELIVERY' ? customer?.addressId : undefined, courier: type === 'DELIVERY' ? courier : undefined,
          note, promisedLocal: f.get('time') || undefined, ...(platform ? { platform, externalId: f.get('external'), productCode: f.get('code') || undefined } : {}),
        });
        done(result.id);
      } catch (e) { setError(errorText(e)); setBusy(false); }
    }}>
      {platform && <div className="grid"><label>Dış sipariş no<RegisterInput label="Dış sipariş no" name="external" required /></label><label>İlk ürünün platform kodu<RegisterInput label="İlk ürünün platform kodu" name="code" /></label></div>}
      <div className="order-entry__section stack order-entry__basket"><h3>Sepet</h3>
      {cart.length === 0 && <p className="order-entry__empty">Henüz ürün eklenmedi.</p>}
      {cart.map((l, i) => <div key={i} className="order-entry__line row spread">{l.quantity} × {pkg?.items.find(it => it.id === l.menuItemId)?.name ?? 'Ürün bulunamadı'} {l.note}<strong>{prices[i] === null ? (pkg ? 'Mevcut değil' : '…') : fmtMoney(prices[i]!)}</strong><button type="button" onClick={() => setCart(cart.filter((_, n) => n !== i))}>Çıkar</button></div>)}
      </div>
      <div className="order-entry__section stack"><h3>Ödeme ve teslimat</h3><div className="grid dispatch-payment"><label>Ödeme<select value={pay} onChange={e => setPay(e.target.value)}>{Object.entries(payments).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label>Teslim saati<input name="time" type="datetime-local" /></label>
      </div>
      <div className="row">{['Kapı no', 'Zili çalma', 'Çatal-kaşık istemiyor', 'Kapıya as'].map(t => <button type="button" key={t} onClick={() => setNote(current => [current, t].filter(Boolean).join(' · ').slice(0, 300))}>{t}</button>)}</div>
      <NoteKeyboard value={note} onChange={setNote} label="Teslim notu" maxLength={300}><label>Teslim notu<input maxLength={300} value={note} enterKeyHint="done" onChange={e => setNote(e.target.value)}
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.blur();
        }} /></label></NoteKeyboard>
      </div>
      {pkg && unavailable && <p role="alert">Bu kanalda bulunmayan ürünleri sepetten çıkarın.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="go order-entry__submit" disabled={!cart.length || busy || !pkg || unavailable}>{platform ? 'Deneme siparişini al' : 'Siparişi aç'}{!!cart.length && !unavailable && ' · ' + fmtMoney(subtotal)}</button>
    </form>
    </div></div>
    {select && (select.item.kind === 'SET' ? <SetMenuDialog {...select} /> : <OptionDialog {...select} />)}
  </section>;
}
