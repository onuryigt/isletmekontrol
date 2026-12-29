import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import type { Client } from './types';
import { CustomFeedback, useGuestForm } from './GuestFeedbackForm';

type Payment = { amount: number; points: number; remaining: number; paid: boolean };
type OrderState = { number: string; status: string };
type TrackingResult = OrderState & { payment?: (Payment & { refunded: number }) | null };
export type Receipt = OrderState & { id: string; orderNumber?: string; loyalty?: Payment };
const stages: Record<string, string> = {
  PENDING: 'Siparişiniz garson onayı bekliyor.', APPROVED: 'Siparişiniz alındı.', REJECTED: 'Sipariş kabul edilmedi.',
  QUEUED: 'Sırada', PREPARING: 'Hazırlanıyor', READY: 'Hazır', SERVED: 'Teslim edildi', CLOSED: 'Sipariş kapandı.',
};

export function Tracking({ receipt, api, session, reset }: { receipt: Receipt; api: Client; session: string; reset?: () => void }) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: 'center' }); }, []);
  const [tracked, set] = useState<TrackingResult>();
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
  useEffect(() => {
    if (reset) {
      const timer = setTimeout(reset, 20000);
      return () => clearTimeout(timer);
    }
  }, [reset]);
  return <section ref={card} className="card stack" role="status">
    {current.number && <h2>Sipariş no · {current.number}</h2>}
    {orderNumber && orderNumber !== current.number && <p>Adisyon no · {orderNumber}</p>}
    <strong>{stages[current.status]}</strong>
    {offline && 'Durum güncellenemedi. Yeniden deneniyor.'}
    {reset && refunded > 0 && <p>İade edilen · {fmtMoney(refunded)}</p>}
    {reset && !ended && <>
      {!!payment?.amount && <p>Puanla ödenen · {fmtMoney(payment.amount)}</p>}
      {payment && !payment.paid && payment.remaining > 0 && <p><strong>Kasada ödenecek · {fmtMoney(payment.remaining)}</strong></p>}
      <p>Numaranızı ekrandan takip edin.{!receipt.loyalty && tracked?.payment === undefined ? ' Ödemeyi kasada yapabilirsiniz.' : ''}</p>
      {payment?.paid && !refunded && <p>Ödemeniz tamamlandı, kasaya gitmeniz gerekmez.</p>}
    </>}
    {reset && <button className="go" onClick={reset}>Yeni sipariş</button>}
  </section>;
}

export function Feedback({ api, session, lang }: { api: Client; session: string; lang?: string }) {
  const form = useGuestForm(api); // qr2: etkin özel form varsa onu göster
  const [sent, done] = useState(false);
  const [stars, rate] = useState(0);
  const [mood, setMood] = useState('');
  const [recommend, choose] = useState<boolean>();
  const [comment, write] = useState('');
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  if (form) return <CustomFeedback form={form} api={api} session={session} lang={lang} />;
  if (sent) return <p role="status">Görüşünüz için teşekkür ederiz.</p>;
  return <details className="card"><summary>Geri bildirim ver</summary>
    <div className="stack">
      <div className="row">Puanınız {[1, 2, 3, 4, 5].map(n => <button key={n} aria-label={n + ' yıldız'} aria-pressed={stars === n} onClick={() => rate(n)}>{n <= stars ? '★' : '☆'}</button>)}</div>
      <div className="row">Deneyiminiz nasıldı? {Object.entries({ GOOD: '🙂 İyi', OK: '😐 Orta', BAD: '🙁 Kötü' }).map(([id, label]) =>
        <button key={id} aria-pressed={mood === id} onClick={() => setMood(id)}>{label}</button>)}</div>
      <div className="row">Tavsiye eder misiniz? {[true, false].map(v => <button key={String(v)} aria-pressed={recommend === v} onClick={() => choose(v)}>{v ? 'Evet' : 'Hayır'}</button>)}</div>
      <label>Görüşünüz<textarea value={comment} onChange={e => write(e.target.value)} maxLength={500} /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy || !(stars || mood || recommend != null || comment.trim())} onClick={async () => {
        wait(true);
        try { await api.post('/feedback', { session, stars: stars || undefined, mood: mood || undefined, recommend, comment }); done(true); }
        catch (e) { fail(errorText(e)); } finally { wait(false); }
      }}>Görüşümü gönder</button>
    </div>
  </details>;
}
