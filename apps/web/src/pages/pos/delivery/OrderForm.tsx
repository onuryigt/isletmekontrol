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
  const [op] = useState(newOpId);
  const [customer, setCustomer] = useState<{ id: string; name: string; addressId?: string }>();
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
  const select = item && pkg ? {
    item, groups, mode: 'add' as const, notePresets: pkg.notePresets, onClose: () => setItem(undefined),
    onSubmit: (r: OptionDialogResult | SetMenuDialogResult) => {
      const lines = 'units' in r && r.units ? r.units.map(u => ({ ...u, menuItemId: item.id, quantity: 1 })) : [{ ...r, menuItemId: item.id }];
      setCart([...cart, ...lines]); setItem(undefined);
    }
  } : null;
  const active = b.platforms.filter(p => p.state === 'OPEN').map(p => p.platform);
  return <section className="stack card">
    <div className="row spread"><h2>Yeni sipariş</h2><button onClick={() => done()}>Vazgeç</button></div>
    <div className="grid">
      <label>Kaynak<select value={platform} onChange={e => { setPlatform(e.target.value); setCourier(e.target.value ? 'PLATFORM' : 'OWN'); }}>
        {b.branch.phone && <option value="">Telefon</option>}
        {active.filter(p => !carriers[p]).map(p => <option key={p} value={p}>{b.labels[p]} · deneme</option>)}
      </select></label>
      <label>Teslim<select value={type} onChange={e => setType(e.target.value)}><option value="DELIVERY">Paket</option><option value="TAKEAWAY">Gel-al</option></select></label>
      {type === 'DELIVERY' && <label>Kurye<select value={courier} onChange={e => setCourier(e.target.value)}>
        {['OWN', ...(platform ? ['PLATFORM'] : []), ...active.filter(p => carriers[p] && b.branch.assign)].map(p => <option value={p} key={p}>{carriers[p]}</option>)}
      </select></label>}
    </div>
    {customer ? <div className="row">{customer.name}<button onClick={() => setCustomer(undefined)}>Müşteri değiştir</button></div> :
      <AddressBook api={api} phone={phone} onPick={(c, a) => { setCustomer({ id: c.id, name: c.name, addressId: a?.id }); setType(a ? 'DELIVERY' : 'TAKEAWAY'); }}
        onRepeat={c => { const last = c.last!; setCustomer({ id: c.id, name: c.name, addressId: last.addressId }); setType(last.ticket.orderType); setCart(last.items); setPay(last.paymentChannel); setNote(last.note); }} />}
    <form className="stack" onSubmit={async e => {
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
      {platform && <div className="grid"><label>Dış sipariş no<input name="external" required /></label><label>İlk ürünün platform kodu<input name="code" /></label></div>}
      <label>Ürün ekle<select value="" onChange={e => setItem(pkg?.items.find(i => i.id === e.target.value))}>
        <option value="">{pkg ? 'Ürün seçin' : 'Fiyatlar yükleniyor…'}</option>
        {pkg?.items.filter(i => !i.openPrice).map(i => <option key={i.id} value={i.id} disabled={i.soldOut}>{i.name} · {i.soldOut ? 'Tükendi' : fmtMoney(i.price)}</option>)}
      </select></label>
      {cart.map((l, i) => <div key={i} className="row spread">{l.quantity} × {pkg?.items.find(it => it.id === l.menuItemId)?.name ?? 'Ürün bulunamadı'} {l.note}<button type="button" onClick={() => setCart(cart.filter((_, n) => n !== i))}>Çıkar</button></div>)}
      <div className="grid"><label>Ödeme<select value={pay} onChange={e => setPay(e.target.value)}>{Object.entries(payments).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label>Teslim saati · {b.timezone}<input name="time" type="datetime-local" /></label>
      </div>
      <div className="row">{['Kapı no', 'Zili çalma', 'Çatal-kaşık istemiyor', 'Kapıya as'].map(t => <button type="button" key={t} onClick={() => setNote([note, t].filter(Boolean).join(' · '))}>{t}</button>)}</div>
      <label>Teslim notu<input maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <button className="go" disabled={!cart.length || busy || !pkg}>{platform ? 'Sahte siparişi al' : 'Siparişi aç'}</button>
    </form>
    {select && (select.item.kind === 'SET' ? <SetMenuDialog {...select} /> : <OptionDialog {...select} />)}
  </section>;
}
