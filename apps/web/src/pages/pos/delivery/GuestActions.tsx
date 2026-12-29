import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import type { Client } from './types';
import { CustomFeedback, useGuestForm } from './GuestFeedbackForm';

export type Receipt = { id: string; number: string; status: string; orderNumber?: string; /** Kioskta üyenin siparişi. */ loyalty?: { amount: number; points: number; remaining: number; paid: boolean } };
const stages: Record<string, string> = {
  PENDING: 'Siparişiniz garson onayı bekliyor.', APPROVED: 'Siparişiniz alındı.', REJECTED: 'Sipariş kabul edilmedi.',
  QUEUED: 'Sırada', PREPARING: 'Hazırlanıyor', READY: 'Hazır', SERVED: 'Teslim edildi', CLOSED: 'Sipariş kapandı.',
};

export function Tracking({ receipt, api, session, reset }: { receipt: Receipt; api: Client; session: string; reset?: () => void }) {
  const card = useRef<HTMLElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: 'center' }); }, []);
  const [current, set] = useState(receipt);
  // Durum yanıtında gelmez; siparişin yanıtından okunur.
  const { orderNumber, loyalty } = receipt;
  // İptal veya birleşme sonrası ilk siparişin tutarı artık yönlendirme için kullanılamaz.
  const ended = current.status === 'CLOSED' || current.status === 'REJECTED';
  const [offline, warn] = useState(false);
  useEffect(() => {
    if (!receipt.id || ['SERVED', 'CLOSED', 'REJECTED'].includes(current.status)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await api.post<Receipt>('/track', { id: receipt.id, session });
        if (!stopped) { set(result); warn(false); }
      } catch { if (!stopped) warn(true); }
      if (!stopped) timer = setTimeout(poll, 4000);
    }
    timer = setTimeout(poll, 3000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [api, session, receipt.id, current.status]);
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
    {reset && !ended && <>
      {!!loyalty?.amount && <p>Puanla ödenen · {fmtMoney(loyalty.amount)}</p>}
      {!!loyalty?.amount && loyalty.remaining > 0 && <p><strong>Kasada ödenecek · {fmtMoney(loyalty.remaining)}</strong></p>}
      <p>Numaranızı ekrandan takip edin.{loyalty?.paid || (loyalty?.amount && !loyalty.remaining) ? '' : ' Ödemeyi kasada yapabilirsiniz.'}</p>
      {loyalty?.paid && <p>Ödemeniz tamamlandı, kasaya gitmeniz gerekmez.</p>}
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
