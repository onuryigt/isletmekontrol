/** Kioskta üye girişi ve puan kullanma (docs/sozlesme/kioskta-uye.md). Kart kodu kazandırır, harcamak için SMS kodu gerekir. */
import { useEffect, useState } from 'react';

import { ApiError } from '../../../api/client';
import { numberFormat } from '../../../i18n';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { pctOfBp } from '../../../lib/loyalty';
import { parseTl } from '../../../lib/posHub';
import { NoteKeyboard } from '../NoteKeyboard';
import { type GuestPhrase, say } from './guestSay';
import { guestWords } from './guestWords';
import type { PastBasket } from './MobileMenu';
import type { Client } from './types';

export type MemberLogin = { card: boolean; sms: boolean; spend: boolean };
export type Member = {
  name: string; method: 'CARD' | 'SMS'; balance: number; canSpend: boolean; expiresInSeconds: number; /** Yalnız SMS girişinde; eski sunucuda yok. */ past?: PastBasket[];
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

export function MemberEntry({ lang, login, only, theme, api, auth, onDone, onClose, onOff, reset }: {
  lang: string;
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
      setError(errorText(e) + (extra.attemptsLeft ? ' ' + say(lang, '{n} deneme hakkınız kaldı.', { n: extra.attemptsLeft }) : ''));
    } finally { setBusy(false); }
  }
  const sendCode = () => run(async () => {
    const r = await api.post<{ retryAfterSec: number }>('/member/code', { ...auth, phone: phone.trim() });
    setSent(true); setCode(''); startWait(r.retryAfterSec);
  });
  const enter = () => run(async () => onDone(await (way === 'card'
    ? api.post<Member>('/member/card', { ...auth, code: card.trim() }) : api.post<Member>('/member/verify', { ...auth, code }))));
  const left = wait ? ` · ${wait} ${say(lang, 'sn')}` : '';
  const asking = way === 'sms' && !sent;
  const ready = way === 'card' ? !!card.trim() : sent ? code.length === 6 : phone.replace(/\D/g, '').length >= 10 && !wait;

  return <main className={'p7 full kiosk ' + (theme ?? '').toLowerCase()}><form className="card stack" onSubmit={(e) => { e.preventDefault(); if (ready) void (asking ? sendCode() : enter()); }}>
    <h1>{say(lang, 'Üye girişi')}</h1>
    {login.card && login.sms && !only && <div className="row" role="group" aria-label={say(lang, 'Giriş yolu')}>
      <button type="button" aria-pressed={way === 'sms'} onClick={() => pick('sms')}>{say(lang, 'Telefonla')}</button>
      <button type="button" aria-pressed={way === 'card'} onClick={() => pick('card')}>{say(lang, 'Kart kodu')}</button></div>}
    {way === 'card' ? <>
      <p>{say(lang, 'Kartınızı okutun ya da kodunu yazın.')}{login.spend && login.sms && ' ' + say(lang, 'Puanınızı kullanmak için telefonla girin.')}</p>
      <NoteKeyboard value={card} onChange={setCard} label={say(lang, 'Kart kodu')} maxLength={64}><label>{say(lang, 'Kart kodu')}<input key="card" autoFocus autoComplete="off" maxLength={64} value={card} onChange={(e) => setCard(e.target.value)} /></label></NoteKeyboard>
    </> : !sent ? <>
      <p>{say(lang, 'Telefonunuza giriş kodu göndereceğiz.')}</p>
      <NoteKeyboard value={phone} onChange={setPhone} label={say(lang, 'Telefon numarası')} maxLength={20}><label>{say(lang, 'Telefon numarası')}<input key="phone" autoFocus autoComplete="off" type="text" inputMode="tel" maxLength={20} placeholder="05…" value={phone} onChange={(e) => setPhone(e.target.value)} /></label></NoteKeyboard>
    </> : <>
      <p role="status">{say(lang, 'Numara kayıtlıysa kod gönderildi.')}</p>
      <NoteKeyboard value={code} onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} label={say(lang, 'SMS kodu')} maxLength={6}><label>{say(lang, 'SMS kodu')}<input key="code" autoFocus autoComplete="off" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label></NoteKeyboard>
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="go" disabled={busy || !ready}>{asking ? say(lang, 'Kod gönder') + left : say(lang, 'Giriş yap')}</button>
    {way === 'sms' && sent && <>
      <button type="button" disabled={busy || !!wait} onClick={() => void sendCode()}>{wait ? say(lang, 'Yeni kod') + left : say(lang, 'Yeni kod gönder')}</button>
      <button type="button" disabled={busy} onClick={() => { setSent(false); setError(''); }}>{say(lang, 'Numarayı değiştir')}</button></>}
    <button type="button" onClick={onClose}>{say(lang, 'Siparişe dön')}</button>
  </form></main>;
}

const REASON: Record<string, GuestPhrase> = {
  SMS_REQUIRED: 'Kartla girdiniz. Puanınızı kullanmak için telefonunuzu doğrulayın.',
  NOT_ENOUGH: 'Bu siparişte kullanılabilecek puanınız yok.',
  FREQUENCY: 'Üye indiriminizi bu dönem kullandınız.',
  FROZEN: 'Üyeliğiniz dondurulmuş. Görevliye başvurun.',
  NOT_AVAILABLE: 'Puanınız bu siparişte kullanılamıyor. Görevliye başvurabilirsiniz.',
};

export function MemberBox({ lang, currency, member, loyalty, spend, busy, canVerify, onSpend, onVerify, onLeave }: { lang: string; currency?: string;
  member: Member; loyalty?: LoyaltyQuote; spend: Spend; busy: boolean; canVerify: boolean; onSpend(s: Spend): void; onVerify(): void; onLeave(): void;
}) {
  const amountLabel = say(lang, 'Kullanılacak tutar ({birim})', { birim: !currency || currency === 'TRY' ? 'TL' : currency });
  const text = spend.draft ?? '';
  const setText = (draft: string) => onSpend({ ...spend, draft });
  const { type, discountRateBp } = member.program;
  const offer = loyalty?.canSpend ? loyalty : undefined;
  const tl = parseTl(text);
  const wanted = tl === null ? null : Math.round(tl * 100);
  const bad = !!text && (wanted === null || wanted <= 0 || !offer || wanted > offer.maxAmount);
  const label = say(lang, type === 'DISCOUNT' ? 'Üye indirimimi kullan' : type === 'STAMP' || offer?.rewards ? 'Ödülümü kullan' : 'Puanımı kullan');
  const balance = type === 'STAMP' ? say(lang, '{n} damga', { n: numberFormat().format(member.balance) }) : say(lang, '{puan} puan', { puan: fmtMoney(member.balance, currency) });
  // Kapatılan harcama ve eksik ödeme yöntemi işletmenin işidir; müşteriye yazılmaz.
  const reason = loyalty && !loyalty.canSpend ? REASON[loyalty.reason] : undefined;
  return <section className="stack rule" aria-label={say(lang, 'Üyelik')}>
    <div className="row spread"><strong>{member.name}{type === 'DISCOUNT' ? discountRateBp ? ' · ' + say(lang, '{oran} üye indirimi', { oran: pctOfBp(discountRateBp) }) : '' : ' · ' + balance}</strong>
      <button type="button" disabled={busy} onClick={onLeave}>{say(lang, 'Üyelikten çık')}</button></div>
    {offer && <label><input type="checkbox" checked={spend.on} disabled={busy} onChange={(e) => onSpend(e.target.checked ? { on: true, seen: offer.amount } : { on: false })} /> {label} · −{fmtMoney(offer.amount, currency)}</label>}
    {offer && spend.on && (offer.rewards?.length ?? 0) > 1 && <div className="row" role="radiogroup" aria-label={say(lang, 'Ödül seçin')}>{offer.rewards!.map((r) => <label key={r.line}>
      <input type="radio" name="kiosk-reward" checked={r.line === (spend.line ?? offer.rewards![0].line)} disabled={busy} onChange={() => onSpend({ on: true, line: r.line, seen: r.amount })} /> {r.name} · −{fmtMoney(r.amount, currency)}</label>)}</div>}
    {offer && spend.on && !offer.exact && <div className="row">
      <NoteKeyboard value={text} onChange={setText} label={amountLabel} maxLength={9}><label>{amountLabel}<input autoComplete="off" inputMode="decimal" maxLength={9} value={text} aria-invalid={bad} placeholder={say(lang, 'En çok {tutar}', { tutar: fmtMoney(offer.maxAmount, currency) })} onChange={(e) => setText(e.target.value)} /></label></NoteKeyboard>
      <button type="button" disabled={busy || bad || !text} onClick={() => onSpend({ on: true, amount: wanted!, seen: wanted! })}>{say(lang, 'Tutarı uygula')}</button></div>}
    {offer && spend.on && text && <small role="status">{bad ? say(lang, 'En çok {tutar} kullanabilirsiniz. Tutarı düzeltin ya da silin.', { tutar: fmtMoney(offer.maxAmount, currency) }) : say(lang, 'Yazdığınız tutarı uygulayın ya da silin.')}</small>}
    {offer && spend.on && <strong>{guestWords(lang).dueCounter} · {fmtMoney(offer.remaining, currency)}</strong>}
    {reason && <small>{say(lang, reason)}</small>}
    {canVerify && loyalty && !loyalty.canSpend && loyalty.reason === 'SMS_REQUIRED' && <button type="button" disabled={busy} onClick={onVerify}>{say(lang, 'Telefonumu doğrula')}</button>}
  </section>;
}
