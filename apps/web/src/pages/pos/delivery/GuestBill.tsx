import { useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { kgText } from '../../../lib/posCatalog';
import { say } from './guestSay';
import { guestWords } from './guestWords';
import type { Client } from './types';

interface Bill {
  currency?: string; lines: { name: string; quantity: number; unit: string | null; total: number }[];
  discountTotal: number; treatTotal: number; serviceCharge: number; total: number; paidTotal: number; remaining: number;
}
const MOST = 50;

/** Masadaki misafirin hesabı: ne yedi, ne ödendi, ne kaldı, kişi başı ne düşüyor; hesabı nasıl ödeyeceğini de buradan söyler. */
export function GuestBill({ api, session, ticketToken, lang, calls, locate, nameOf }: {
  api: Client; session: string; ticketToken?: string | null; lang: string; /** Garson çağırma açık. */ calls: boolean;
  /** Şube konumu doğrulanıyorsa misafirin konumu. */ locate(): Promise<object>; nameOf(name: string): string;
}) {
  const [opened, setOpened] = useState(false);
  const [bill, setBill] = useState<Bill>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(1);
  const [asked, setAsked] = useState(false);
  const w = guestWords(lang);
  const title = say(lang, 'Hesabım');
  async function run(work: (where: object) => Promise<void>) {
    setBusy(true); setError('');
    try { await work(await locate()); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  const load = () => run(async where => { setBill(await api.post<Bill>('/bill', { session, ...where, ticketToken })); });
  const ask = (payBy: 'CASH' | 'CARD') => run(async where => {
    await api.post('/call', { session, ...where, kind: 'BILL', payBy, ...(people > 1 ? { people } : {}) });
    setAsked(true);
  });
  const toggle = () => {
    setOpened(!opened); setAsked(false);
    if (!opened && ticketToken) void load();
  };
  const money = (amount: number) => fmtMoney(amount, bill?.currency);
  const row = (label: string, amount: number, minus = false) => <div className="row spread"><span>{label}</span><span>{minus && '−'}{money(amount)}</span></div>;
  const turn = (by: number) => { setPeople(people + by); setAsked(false); };
  return <>
    <button type="button" aria-expanded={opened} onClick={toggle}>{title}</button>
    {opened && <section className="card stack" aria-label={title}>
      <div className="row spread"><h2>{title}</h2>
        {ticketToken && <button type="button" disabled={busy} onClick={load}>{error && !bill ? say(lang, 'Yeniden dene') : w.refresh}</button>}</div>
      {!ticketToken && <p>{say(lang, 'Masada açık adisyon yok.')} <button type="button" onClick={() => window.location.reload()}>{w.refresh}</button></p>}
      {error && <p role="alert">{error}</p>}
      {!bill && busy && <p role="status">{say(lang, 'Yükleniyor…')}</p>}
      {bill && !bill.lines.length && <p>{say(lang, 'Hesabınız henüz boş.')}</p>}
      {bill && !!bill.lines.length && <>
        <div>{bill.lines.map((l, i) => <div className="row spread rule" key={i}>
          <span>{l.unit ? kgText(l.quantity) + ' ' + l.unit : l.quantity + ' ×'} {nameOf(l.name)}</span><span>{money(l.total)}</span></div>)}</div>
        {bill.treatTotal > 0 && row(say(lang, 'İkram'), bill.treatTotal, true)}
        {bill.discountTotal > 0 && row(say(lang, 'İndirim'), bill.discountTotal, true)}
        {bill.serviceCharge > 0 && row(say(lang, 'Servis'), bill.serviceCharge)}
        {row(say(lang, 'Toplam'), bill.total)}
        {bill.paidTotal > 0 && row(say(lang, 'Ödenen'), bill.paidTotal, true)}
        {bill.remaining === 0 ? bill.paidTotal > 0 && <p role="status">{say(lang, 'Hesap ödendi. Teşekkür ederiz.')}</p> : <>
          <div className="row spread"><strong>{say(lang, 'Kalan')}</strong><strong>{money(bill.remaining)}</strong></div>
          <div className="row spread"><span>{say(lang, 'Kişi sayısı')}</span><div className="row">
            <button type="button" aria-label={say(lang, 'Kişi sayısını azalt')} disabled={people <= 1} onClick={() => turn(-1)}>−</button>
            <span aria-live="polite">{people}</span>
            <button type="button" aria-label={say(lang, 'Kişi sayısını artır')} disabled={people >= MOST} onClick={() => turn(1)}>+</button></div></div>
          {/* Yukarı yuvarlanır: toplanan para hesabın altında kalmaz. */}
          {people > 1 && <div className="row spread"><span>{say(lang, 'Kişi başı')}</span><strong>{money(Math.ceil(bill.remaining / people))}</strong></div>}
          {calls && <div className="row">
            <button type="button" className="go" disabled={busy} onClick={() => ask('CARD')}>{say(lang, 'Kartla ödeyeceğim')}</button>
            <button type="button" className="go" disabled={busy} onClick={() => ask('CASH')}>{say(lang, 'Nakit ödeyeceğim')}</button></div>}
          {asked && <p role="status">{say(lang, 'Hesap istendi. Garson masanıza gelecek.')}</p>}
        </>}
        <small>{say(lang, 'Bilgi içindir, mali belge değildir.')}</small>
      </>}
    </section>}
  </>;
}
