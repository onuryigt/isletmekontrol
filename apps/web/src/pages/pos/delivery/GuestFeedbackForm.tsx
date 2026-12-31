// qr2: misafir menüsünde etkin özel geri bildirim formu. Form yoksa GuestActions'taki sabit form kullanılır.
import { useEffect, useState } from 'react';
import { errorText } from '../../../components/common';
import type { Client } from './types';

export type QuestionKind = 'STARS' | 'YES_NO' | 'CHOICE' | 'TEXT';
export type GuestQuestion = { id: string; kind: QuestionKind; label: string; i18n?: Record<string, string>; required: boolean; options?: { id: string; label: string; i18n?: Record<string, string> }[] };
export type GuestForm = { id: string; name: string; welcome?: string | null; i18n?: { name?: Record<string, string>; welcome?: Record<string, string> }; questions: GuestQuestion[] };

type Words = { open: string; send: string; thanks: string; yes: string; no: string; required: string; star: (n: number) => string; missing: string; answer: string };
// Misafir dilinde sabit arayüz metinleri (menünün dil seçimiyle aynı diller).
export const GUEST_WORDS: Record<string, Words> = {
  tr: { open: 'Geri bildirim ver', send: 'Görüşümü gönder', thanks: 'Görüşünüz için teşekkür ederiz.', yes: 'Evet', no: 'Hayır', required: 'zorunlu', star: n => `${n} / 5 yıldız`, missing: 'Zorunlu soruları yanıtlayın.', answer: 'Yanıtınız' },
  en: { open: 'Give feedback', send: 'Send feedback', thanks: 'Thank you for your feedback.', yes: 'Yes', no: 'No', required: 'required', star: n => `${n} of 5 stars`, missing: 'Please answer the required questions.', answer: 'Your answer' },
  ru: { open: 'Оставить отзыв', send: 'Отправить отзыв', thanks: 'Спасибо за ваш отзыв.', yes: 'Да', no: 'Нет', required: 'обязательно', star: n => `Оценка ${n} из 5`, missing: 'Ответьте на обязательные вопросы.', answer: 'Ваш ответ' },
  de: { open: 'Feedback geben', send: 'Feedback senden', thanks: 'Vielen Dank für Ihr Feedback.', yes: 'Ja', no: 'Nein', required: 'Pflichtfeld', star: n => `${n} von 5 Sternen`, missing: 'Bitte beantworten Sie die Pflichtfragen.', answer: 'Ihre Antwort' },
  fr: { open: 'Donner votre avis', send: "Envoyer l'avis", thanks: 'Merci pour votre avis.', yes: 'Oui', no: 'Non', required: 'obligatoire', star: n => `${n} étoiles sur 5`, missing: 'Répondez aux questions obligatoires.', answer: 'Votre réponse' },
  es: { open: 'Dar su opinión', send: 'Enviar opinión', thanks: 'Gracias por su opinión.', yes: 'Sí', no: 'No', required: 'obligatorio', star: n => `${n} de 5 estrellas`, missing: 'Responda las preguntas obligatorias.', answer: 'Su respuesta' },
  ar: { open: 'أضف رأيك', send: 'إرسال الرأي', thanks: 'شكرًا على رأيك.', yes: 'نعم', no: 'لا', required: 'مطلوب', star: n => `${n} من 5 نجوم`, missing: 'أجب عن الأسئلة المطلوبة.', answer: 'إجابتك' },
  uz: { open: 'Fikr bildirish', send: 'Fikrni yuborish', thanks: 'Fikringiz uchun rahmat.', yes: 'Ha', no: 'Yoʻq', required: 'majburiy', star: n => `5 dan ${n} yulduz`, missing: 'Majburiy savollarga javob bering.', answer: 'Javobingiz' },
  pl: { open: 'Wystaw opinię', send: 'Wyślij opinię', thanks: 'Dziękujemy za opinię.', yes: 'Tak', no: 'Nie', required: 'wymagane', star: n => `Ocena ${n} z 5`, missing: 'Odpowiedz na wymagane pytania.', answer: 'Twoja odpowiedź' },
  ro: { open: 'Lasă o părere', send: 'Trimite părerea', thanks: 'Mulțumim pentru părere.', yes: 'Da', no: 'Nu', required: 'obligatoriu', star: n => `${n} din 5 stele`, missing: 'Răspundeți la întrebările obligatorii.', answer: 'Răspunsul dvs.' },
  sr: { open: 'Ostavite utisak', send: 'Pošalji utisak', thanks: 'Hvala na povratnoj informaciji.', yes: 'Da', no: 'Ne', required: 'obavezno', star: n => `Ocena ${n} od 5`, missing: 'Odgovorite na obavezna pitanja.', answer: 'Vaš odgovor' },
  nl: { open: 'Feedback geven', send: 'Feedback versturen', thanks: 'Bedankt voor uw feedback.', yes: 'Ja', no: 'Nee', required: 'verplicht', star: n => `${n} van 5 sterren`, missing: 'Beantwoord de verplichte vragen.', answer: 'Uw antwoord' },
};

export const feedbackWords = (lang: string): Words => GUEST_WORDS[lang.toLowerCase().split(/[-_]/)[0]] ?? GUEST_WORDS.en;

/** Etkin formu okur; yoksa, hata olursa ya da yanıt biçimi beklenmedikse null döner. */
export function useGuestForm(api: Client) {
  const [form, setForm] = useState<GuestForm | null>(null);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.get<{ form?: GuestForm | null }>('/feedback-form')).then(r => {
      const f = r && typeof r === 'object' ? r.form : null;
      if (live && f && Array.isArray(f.questions) && f.questions.length) setForm(f);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [api]);
  return form;
}

type Value = number | boolean | string;
export function CustomFeedback({ form, api, session, lang = 'tr', ticketToken }: { form: GuestForm; api: Client; session: string; lang?: string; ticketToken?: string | null }) {
  const w = feedbackWords(lang);
  const tr = (base: string, i18n?: Record<string, string>) => (lang !== 'tr' && i18n?.[lang]) || base;
  const [values, setValues] = useState<Record<string, Value>>({});
  const [sent, done] = useState(false);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  if (sent) return <p role="status" lang={lang}>{w.thanks}</p>;
  const set = (id: string, v: Value) => { fail(''); setValues(prev => ({ ...prev, [id]: v })); };
  const filled = (q: GuestQuestion) => { const v = values[q.id]; return v !== undefined && !(typeof v === 'string' && !v.trim()); };
  const any = form.questions.some(filled);
  async function submit() {
    if (form.questions.some(q => q.required && !filled(q))) { fail(w.missing); return; }
    wait(true);
    try {
      await api.post('/feedback', { session, formId: form.id, answers: form.questions.filter(filled).map(q => ({ questionId: q.id, value: values[q.id] })), ...(ticketToken ? { ticketToken } : {}) });
      done(true);
    } catch (e) { fail(errorText(e)); } finally { wait(false); }
  }
  return <details className="card" lang={lang}><summary>{w.open}</summary>
    <div className="stack">
      <strong>{tr(form.name, form.i18n?.name)}</strong>
      {form.welcome && <p>{tr(form.welcome, form.i18n?.welcome)}</p>}
      {form.questions.map(q => {
        const label = tr(q.label, q.i18n);
        const head = <legend>{label}{q.required && <small> · {w.required}</small>}</legend>;
        if (q.kind === 'TEXT') return <label key={q.id} className="stack">{label}{q.required && <small> · {w.required}</small>}
          <textarea value={(values[q.id] as string) ?? ''} maxLength={500} aria-required={q.required} onChange={e => set(q.id, e.target.value)} /></label>;
        return <fieldset key={q.id} className="row" aria-required={q.required}>{head}
          {q.kind === 'STARS' && [1, 2, 3, 4, 5].map(n => <button type="button" key={n} aria-label={label + ': ' + w.star(n)} aria-pressed={values[q.id] === n}
            onClick={() => set(q.id, n)}>{n <= ((values[q.id] as number) || 0) ? '★' : '☆'}</button>)}
          {q.kind === 'YES_NO' && [true, false].map(v => <button type="button" key={String(v)} aria-pressed={values[q.id] === v} onClick={() => set(q.id, v)}>{v ? w.yes : w.no}</button>)}
          {q.kind === 'CHOICE' && q.options?.map(o => <button type="button" key={o.id} aria-pressed={values[q.id] === o.id} onClick={() => set(q.id, o.id)}>{tr(o.label, o.i18n)}</button>)}
        </fieldset>;
      })}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy || !any} onClick={() => void submit()}>{w.send}</button>
    </div>
  </details>;
}
