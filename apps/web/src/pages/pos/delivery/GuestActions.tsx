import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { say } from './guestSay';
import { guestWords } from './guestWords';
import type { Client } from './types';
import { CustomFeedback, feedbackWords, useGuestForm } from './GuestFeedbackForm';

type Payment = { amount: number; points: number; remaining: number; paid: boolean };
type OrderState = { number: string; status: string };
type TrackingResult = OrderState & { /** Hazır olmaya kalan dakika; bilinmiyorsa gelmez. */ readyIn?: number; /** Adrese giden sipariş. */ delivery?: boolean; payment?: (Payment & { refunded: number }) | null };
export type Receipt = OrderState & { currency?: string; id: string; orderNumber?: string; loyalty?: Payment; delivery?: boolean };
export function Tracking({ receipt, api, session, reset, items, onRepeat, lang = 'tr' }: { lang?: string; receipt: Receipt; api: Client; session: string; reset?: () => void; /** Siparişte istenenler, misafirin dilinde. */ items?: string[]; onRepeat?: () => void }) {
  const { currency } = receipt;
  const w = guestWords(lang);
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: 'center' }); }, []);
  const [tracked, set] = useState<TrackingResult>();
  const home = (tracked ?? receipt).delivery;
  const stages: Record<string, string> = {
    PENDING: home ? say(lang, 'Siparişiniz restoranın onayını bekliyor.') : w.pending, APPROVED: w.approved, REJECTED: w.rejected, QUEUED: w.queued,
    PREPARING: w.preparing, READY: w.ready, SERVED: home ? say(lang, 'Teslim edildi') : w.served, ON_WAY: say(lang, 'Siparişiniz yolda'), CLOSED: w.closed,
  };
  const current = tracked ?? receipt;
  const { orderNumber } = receipt;
  // İptal veya birleşme sonrası ilk siparişin tutarı artık yönlendirme için kullanılamaz.
  const ended = current.status === 'CLOSED' || current.status === 'REJECTED';
  const [offline, warn] = useState(false);
  // İlk sorgudan sonra tutar gizlenmişse ilk siparişe geri dönme.
  const payment = offline ? undefined : tracked ? tracked.payment : receipt.loyalty;
  const refunded = offline ? 0 : tracked?.payment?.refunded ?? 0;
  // Mutfak teslimi tahsilatı bitirmez. Kiosk 20 saniyede sıfırlanana dek ödemeyi izle.
  const stopTracking = ended || (current.status === 'SERVED' && !reset);
  useEffect(() => {
    if (!receipt.id || stopTracking) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await api.post<TrackingResult>('/track', { id: receipt.id, session });
        if (!stopped) { set(result); warn(false); }
      } catch { if (!stopped) warn(true); }
      if (!stopped) timer = setTimeout(poll, 4000);
    }
    timer = setTimeout(poll, 3000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [api, session, receipt.id, current.status, stopTracking]);
  // Çift dokunuş siparişi iki kez eklemesin.
  const repeatedAt = useRef(-Infinity);
  const repeat = () => {
    const now = performance.now();
    if (now - repeatedAt.current < 1000) return;
    repeatedAt.current = now;
    onRepeat?.();
  };
  useEffect(() => {
    if (reset) {
      const timer = setTimeout(reset, 20000);
      return () => clearTimeout(timer);
    }
  }, [reset]);
  return <section ref={card} lang={lang} dir={/^ar(?:$|[-_])/i.test(lang) ? 'rtl' : 'ltr'} className="card stack" role="status">
    {current.number && <h2>{w.orderNo} · {current.number}</h2>}
    {orderNumber && orderNumber !== current.number && <p>{w.billNo} · {orderNumber}</p>}
    <strong>{stages[current.status]}</strong>
    {!!tracked?.readyIn && !offline && <span>{say(lang, 'Yaklaşık {n} dakikaya hazır olur.', { n: tracked.readyIn })}</span>}
    {!!items?.length && <ul className="ordered">{items.map((text, i) => <li key={i}>{text}</li>)}</ul>}
    {offline && w.retryStatus}
    {reset && refunded > 0 && <p>{w.refund} · {fmtMoney(refunded, currency)}</p>}
    {reset && !ended && <>
      {!!payment?.amount && <p>{w.paidPoints} · {fmtMoney(payment.amount, currency)}</p>}
      {payment && !payment.paid && payment.remaining > 0 && <p><strong>{w.dueCounter} · {fmtMoney(payment.remaining, currency)}</strong></p>}
      <p>{w.watchNumber}{!receipt.loyalty && tracked?.payment === undefined ? ' ' + w.payCounter : ''}</p>
      {payment?.paid && !refunded && <p>{w.paidFull}</p>}
    </>}
    {onRepeat && <button onClick={repeat}>{say(lang, 'Aynısını sepete ekle')}</button>}
    {reset && <button className="go" onClick={reset}>{w.newOrder}</button>}
  </section>;
}

export function Feedback({ api, session, lang = 'tr', ticketToken }: { api: Client; session: string; lang?: string; /** Menünün açıldığı hesap; puan başka hesaba yazılmaz. */ ticketToken?: string | null }) {
  const form = useGuestForm(api); // qr2: etkin özel form varsa onu göster
  const [sent, done] = useState(false);
  const [stars, rate] = useState(0);
  const [mood, setMood] = useState('');
  const [recommend, choose] = useState<boolean>();
  const [comment, write] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  if (form) return <CustomFeedback form={form} api={api} session={session} lang={lang} ticketToken={ticketToken} />;
  const f = feedbackWords(lang);
  if (sent) return <p role="status" lang={lang}>{f.thanks}</p>;
  return <details className="card" lang={lang}><summary>{f.open}</summary>
    <div className="stack">
      <div className="row">{say(lang, 'Puanınız')} {[1, 2, 3, 4, 5].map(n => <button key={n} aria-label={say(lang, '{n} yıldız', { n })} aria-pressed={stars === n} onClick={() => rate(n)}>{n <= stars ? '★' : '☆'}</button>)}</div>
      <div className="row">{say(lang, 'Deneyiminiz nasıldı?')} {([['GOOD', '🙂', 'İyi'], ['OK', '😐', 'Orta'], ['BAD', '🙁', 'Kötü']] as const).map(([id, face, label]) =>
        <button key={id} aria-pressed={mood === id} onClick={() => setMood(id)}>{face} {say(lang, label)}</button>)}</div>
      <div className="row">{say(lang, 'Tavsiye eder misiniz?')} {[true, false].map(v => <button key={String(v)} aria-pressed={recommend === v} onClick={() => choose(v)}>{v ? f.yes : f.no}</button>)}</div>
      <label>{say(lang, 'Görüşünüz')}<textarea value={comment} onChange={e => write(e.target.value)} maxLength={500} /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy || !(stars || mood || recommend != null || comment.trim())} onClick={async () => {
        wait(true);
        try { await api.post('/feedback', { session, stars: stars || undefined, mood: mood || undefined, recommend, comment, ...(ticketToken ? { ticketToken } : {}) }); done(true); }
        catch (e) { fail(errorText(e)); } finally { wait(false); }
      }}>{f.send}</button>
    </div>
  </details>;
}
