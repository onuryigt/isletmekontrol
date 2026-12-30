/** Kioskta üye girişi ve puan kullanma (docs/sozlesme/kioskta-uye.md). Kart kodu kazandırır, harcamak için SMS kodu gerekir. */
import { useEffect, useState } from 'react';

import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { balanceLabel, pctOfBp } from '../../../lib/loyalty';
import { parseTl } from '../../../lib/posHub';
import { NoteKeyboard } from '../NoteKeyboard';
import type { Client } from './types';

export type MemberLogin = { card: boolean; sms: boolean; spend: boolean };
export type Member = {
  name: string; method: 'CARD' | 'SMS'; balance: number; canSpend: boolean; expiresInSeconds: number;
  program: { type: 'POINTS' | 'STAMP' | 'DISCOUNT'; name: string | null; stampThreshold: number | null; stampReward: string | null; discountRateBp: number | null };
};
export type LoyaltyQuote =
  | { canSpend: false; reason: string }
  | { canSpend: true; reason: null; amount: number; maxAmount: number; exact: boolean; points: number; remaining: number; rewards?: { line: number; name: string; amount: number; points: number }[] };
/**
 * `on`: üye puanını bu siparişte kullanıyor. `seen`: seçerken gördüğü tutar; hesap başka tutar verirse seçim kalkar,
 * görülmeyen tutar gönderilmez. Tutar ve ödül kalemi seçilmediyse sunucu en yükseğini verir.
 * `draft`: yazılıp uygulanmamış tutar; dururken sipariş gönderilmez.
 */
export type Spend = { on: boolean; seen?: number; amount?: number; line?: number; draft?: string };
type Way = 'sms' | 'card';

/** Kod yeniden istenene kadar kalan saniye. */
function useWait() {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(0);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (!left) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [left]);
  return [left, (seconds: number) => { setNow(Date.now()); setUntil(Date.now() + seconds * 1000); }] as const;
}

export function MemberEntry({ login, only, theme, api, auth, onDone, onClose, onOff, reset }: {
  login: MemberLogin; /** Kartla giren üye harcamak için yalnız telefonunu doğrular. */ only?: Way; theme?: string; api: Client;
  auth: { session: string; ticketToken?: string | null }; onDone(m: Member): void; onClose(): void; onOff(): void; reset(): void;
}) {
  const [way, setWay] = useState<Way>(only ?? (login.sms ? 'sms' : 'card'));
  const [card, setCard] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, startWait] = useWait();
  const pick = (w: Way) => { setWay(w); setError(''); };

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (e) {
      const api = e instanceof ApiError ? e : undefined;
      const extra = (api?.details ?? {}) as { attemptsLeft?: number; retryAfterSec?: number };
      if (api?.code === 'POS_KIOSK_OUT_OF_SERVICE') return reset();
      if (api?.code === 'POS_KIOSK_MEMBER_OFF' || api?.code === 'LOYALTY_PROGRAM_INACTIVE') return onOff();
      if (api?.code === 'CODE_LOCKED' || api?.code === 'CODE_EXPIRED') { setSent(false); setCode(''); }
      if (api?.code === 'CODE_COOLDOWN' && extra.retryAfterSec) startWait(extra.retryAfterSec);
      if (api?.code === 'SMS_DISABLED' && login.card && !only) setWay('card');
      setError(errorText(e) + (extra.attemptsLeft ? ` ${extra.attemptsLeft} deneme hakkınız kaldı.` : ''));
    } finally { setBusy(false); }
  }
  const sendCode = () => run(async () => {
    const r = await api.post<{ retryAfterSec: number }>('/member/code', { ...auth, phone: phone.trim() });
    setSent(true); setCode(''); startWait(r.retryAfterSec);
  });
  const enter = () => run(async () => onDone(await (way === 'card'
    ? api.post<Member>('/member/card', { ...auth, code: card.trim() }) : api.post<Member>('/member/verify', { ...auth, code }))));
  const asking = way === 'sms' && !sent;
  const ready = way === 'card' ? !!card.trim() : sent ? code.length === 6 : phone.replace(/\D/g, '').length >= 10 && !wait;

  return <main className={'p7 full kiosk ' + (theme ?? '').toLowerCase()}><form className="card stack" onSubmit={(e) => { e.preventDefault(); if (ready) void (asking ? sendCode() : enter()); }}>
    <h1>Üye girişi</h1>
    {login.card && login.sms && !only && <div className="row" role="group" aria-label="Giriş yolu">
      <button type="button" aria-pressed={way === 'sms'} onClick={() => pick('sms')}>Telefonla</button>
      <button type="button" aria-pressed={way === 'card'} onClick={() => pick('card')}>Kart kodu</button></div>}
    {way === 'card' ? <>
      <p>Kartınızı okutun ya da kodunu yazın.{login.spend && login.sms && ' Puanınızı kullanmak için telefonla girin.'}</p>
      <NoteKeyboard value={card} onChange={setCard} label="Kart kodu" maxLength={64}><label>Kart kodu<input key="card" autoFocus autoComplete="off" maxLength={64} value={card} onChange={(e) => setCard(e.target.value)} /></label></NoteKeyboard>
    </> : !sent ? <>
      <p>Telefonunuza giriş kodu göndereceğiz.</p>
      <NoteKeyboard value={phone} onChange={setPhone} label="Telefon numarası" maxLength={20}><label>Telefon numarası<input key="phone" autoFocus autoComplete="off" type="text" inputMode="tel" maxLength={20} placeholder="05…" value={phone} onChange={(e) => setPhone(e.target.value)} /></label></NoteKeyboard>
    </> : <>
      <p role="status">Numara kayıtlıysa kod gönderildi.</p>
      <NoteKeyboard value={code} onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} label="SMS kodu" maxLength={6}><label>SMS kodu<input key="code" autoFocus autoComplete="off" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label></NoteKeyboard>
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="go" disabled={busy || !ready}>{asking ? (wait ? `Kod gönder · ${wait} sn` : 'Kod gönder') : 'Giriş yap'}</button>
    {way === 'sms' && sent && <>
      <button type="button" disabled={busy || !!wait} onClick={() => void sendCode()}>{wait ? `Yeni kod · ${wait} sn` : 'Yeni kod gönder'}</button>
      <button type="button" disabled={busy} onClick={() => { setSent(false); setError(''); }}>Numarayı değiştir</button></>}
    <button type="button" onClick={onClose}>Siparişe dön</button>
  </form></main>;
}

const REASON: Record<string, string> = {
  SMS_REQUIRED: 'Kartla girdiniz. Puanınızı kullanmak için telefonunuzu doğrulayın.',
  NOT_ENOUGH: 'Bu siparişte kullanılabilecek puanınız yok.',
  FREQUENCY: 'Üye indiriminizi bu dönem kullandınız.',
  FROZEN: 'Üyeliğiniz dondurulmuş. Görevliye başvurun.',
  NOT_AVAILABLE: 'Puanınız bu siparişte kullanılamıyor. Görevliye başvurabilirsiniz.',
};

export function MemberBox({ currency, member, loyalty, spend, busy, canVerify, onSpend, onVerify, onLeave }: { currency?: string;
  member: Member; loyalty?: LoyaltyQuote; spend: Spend; busy: boolean; canVerify: boolean; onSpend(s: Spend): void; onVerify(): void; onLeave(): void;
}) {
  const amountLabel = 'Kullanılacak tutar (' + (!currency || currency === 'TRY' ? 'TL' : currency) + ')';
  const text = spend.draft ?? '';
  const setText = (draft: string) => onSpend({ ...spend, draft });
  const { type, discountRateBp } = member.program;
  const offer = loyalty?.canSpend ? loyalty : undefined;
  const tl = parseTl(text);
  const wanted = tl === null ? null : Math.round(tl * 100);
  const bad = !!text && (wanted === null || wanted <= 0 || !offer || wanted > offer.maxAmount);
  const label = type === 'DISCOUNT' ? 'Üye indirimimi kullan' : type === 'STAMP' || offer?.rewards ? 'Ödülümü kullan' : 'Puanımı kullan';
  // Kapatılan harcama ve eksik ödeme yöntemi işletmenin işidir; müşteriye yazılmaz.
  const reason = loyalty && !loyalty.canSpend ? REASON[loyalty.reason] : '';
  return <section className="stack rule" aria-label="Üyelik">
    <div className="row spread"><strong>{member.name}{type === 'DISCOUNT' ? discountRateBp ? ` · ${pctOfBp(discountRateBp)} üye indirimi` : '' : ' · ' + balanceLabel(type, member.balance, currency)}</strong>
      <button type="button" disabled={busy} onClick={onLeave}>Üyelikten çık</button></div>
    {offer && <label><input type="checkbox" checked={spend.on} disabled={busy} onChange={(e) => onSpend(e.target.checked ? { on: true, seen: offer.amount } : { on: false })} /> {label} · −{fmtMoney(offer.amount, currency)}</label>}
    {offer && spend.on && (offer.rewards?.length ?? 0) > 1 && <div className="row" role="radiogroup" aria-label="Ödül seçin">{offer.rewards!.map((r) => <label key={r.line}>
      <input type="radio" name="kiosk-reward" checked={r.line === (spend.line ?? offer.rewards![0].line)} disabled={busy} onChange={() => onSpend({ on: true, line: r.line, seen: r.amount })} /> {r.name} · −{fmtMoney(r.amount, currency)}</label>)}</div>}
    {offer && spend.on && !offer.exact && <div className="row">
      <NoteKeyboard value={text} onChange={setText} label={amountLabel} maxLength={9}><label>{amountLabel}<input autoComplete="off" inputMode="decimal" maxLength={9} value={text} aria-invalid={bad} placeholder={'En çok ' + fmtMoney(offer.maxAmount, currency)} onChange={(e) => setText(e.target.value)} /></label></NoteKeyboard>
      <button type="button" disabled={busy || bad || !text} onClick={() => onSpend({ on: true, amount: wanted!, seen: wanted! })}>Tutarı uygula</button></div>}
    {offer && spend.on && text && <small role="status">{bad ? `En çok ${fmtMoney(offer.maxAmount, currency)} kullanabilirsiniz. Tutarı düzeltin ya da silin.` : 'Yazdığınız tutarı uygulayın ya da silin.'}</small>}
    {offer && spend.on && <strong>Kasada ödenecek · {fmtMoney(offer.remaining, currency)}</strong>}
    {reason && <small>{reason}</small>}
    {canVerify && loyalty && !loyalty.canSpend && loyalty.reason === 'SMS_REQUIRED' && <button type="button" disabled={busy} onClick={onVerify}>Telefonumu doğrula</button>}
  </section>;
}
