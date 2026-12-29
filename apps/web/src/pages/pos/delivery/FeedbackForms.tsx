// qr2: QR geri bildirim formları. Form listesi, sıralı soru düzenleyicisi ve soru bazlı sonuçlar.
import { Box } from '@mui/material';
import { useEffect, useState } from 'react';
import { errorText, Loading } from '../../../components/common';
import { ExportMenu } from '../../../components/table/ExportMenu';
import type { ExportTable } from '../../../components/table/exportTable';
import { LANG_LABEL, LANGS } from '../../../lib/posCatalog';
import type { QuestionKind } from './GuestFeedbackForm';
import { draggingSx, useSortable } from '../../panel/pos/Sortable';
import { SeenAll, SeenLine, useSeen, type SeenMark } from './FeedbackSeen';
import { useRead } from './shared';
import { numberFormat, t as translate, tx } from '../../../i18n';
import { fmtPct } from '../../../lib/format';
import { panelPath, panelWhen as when, type Client } from './types';

type FormRow = { id: string; name: string; welcome?: string | null; active: boolean; questions: number; responses: number; lastResponseAt: string | null; unseen?: number };
type Names = Record<string, string>;
type DetailQuestion = { id: string; kind: QuestionKind; label: string; i18n: Names; required: boolean; answers: number; options: { id: string; label: string; i18n?: Names; answers: number }[] };
type Detail = { id: string; name: string; welcome: string; active: boolean; i18n: { name: Names; welcome: Names }; questions: DetailQuestion[]; archived: { id: string; label: string; answers: number }[] };
type DraftOption = { key: string; id?: string; label: string; i18n: Names; answers: number };
type DraftQuestion = { key: string; id?: string; kind: QuestionKind; label: string; i18n: Names; required: boolean; answers: number; options: DraftOption[] };
type Result = {
  id: string; kind: QuestionKind; label: string; required: boolean; archived: boolean; count: number;
  average?: number | null; distribution?: { star: number; count: number; shareBp: number }[];
  yes?: number; no?: number; yesBp?: number | null;
  options?: { id: string; label: string; archived: boolean; count: number; shareBp: number }[];
  latest?: { text: string; createdAt: string }[];
};
export type FormReport = {
  form: { id: string; name: string; active: boolean; archived: boolean }; range: { from: string; to: string }; timezone: string;
  responses: number; questions: Result[]; rows: ({ id: string; createdAt: string; table: string | null; answers: Record<string, string> } & SeenMark)[];
  asOf?: string; unseen?: number;
};

export const KIND_LABEL: Record<QuestionKind, string> = { STARS: tx('Yıldız (1–5)'), YES_NO: tx('Evet / Hayır'), CHOICE: tx('Çoktan seçmeli (tek seçim)'), TEXT: tx('Kısa metin') };
let seq = 0;
const key = () => 'k' + ++seq;
const pct = (bp: number | null | undefined) => bp == null ? '—' : fmtPct(bp / 100, 2);
const cleanNames = (n: Names) => Object.fromEntries(Object.entries(n).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));

type View = { mode: 'list' } | { mode: 'edit'; id?: string } | { mode: 'results'; id: string };
export function FeedbackForms({ api }: { api: Client }) {
  const [view, setView] = useState<View>({ mode: 'list' });
  const [notice, setNotice] = useState('');
  const back = (message = '') => { setNotice(message); setView({ mode: 'list' }); };
  if (view.mode === 'edit') return <FormEditor api={api} id={view.id} done={back} />;
  if (view.mode === 'results') return <FormResults api={api} id={view.id} back={() => back()} />;
  return <FormList api={api} notice={notice} open={setView} />;
}

function FormList({ api, notice, open }: { api: Client; notice: string; open: (v: View) => void }) {
  const { data, error, setError, refresh } = useRead<{ forms: FormRow[]; timezone?: string; unseen?: number }>(api, '/feedback-forms');
  const [busy, setBusy] = useState('');
  const [archiving, setArchiving] = useState('');
  const [message, setMessage] = useState(notice);
  async function act(id: string, path: string, body: unknown, done: string) {
    setBusy(id); setMessage(''); setError('');
    try { await api.post('/feedback-forms/' + id + path, body); await refresh(); setMessage(done); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); setArchiving(''); }
  }
  if (!data) return error ? <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{translate('Yeniden dene')}</button></p> : <Loading />;
  const active = data.forms.find(f => f.active);
  return <section className="stack" aria-labelledby="qr-forms-heading" data-tour="g-geri-bildirim-liste">
    <div className="row spread"><div><h2 id="qr-forms-heading">{translate('Geri bildirim formları')}</h2>
      <p className="hint">{translate('Misafir QR menüde aynı anda bu şubenin tek etkin formunu görür. Etkin form yoksa standart form (yıldız, ruh hali, tavsiye, yorum) gösterilir.')}</p></div>
      <button type="button" data-tour="g-geri-bildirim-yeni" onClick={() => open({ mode: 'edit' })}>{translate('Yeni form')}</button></div>
    <p className="card" role="note" data-tour="g-geri-bildirim-etkin">{active ? <>{translate('Misafire gösterilen form')}: <strong>{active.name}</strong></> : translate('Şu an standart form gösteriliyor.')}</p>
    {!!data.unseen && <div className="row"><span>{translate('Bu şubede görülmemiş {n} görüş var.', { n: data.unseen })}</span> <a className="link" href={panelPath + 'rapor'}>{translate('Görüşleri aç')}</a></div>}
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {!data.forms.length && <div className="card stack"><p>{translate('Henüz form yok. Yeni form oluşturup sorularınızı sıralayın, sonra “Misafire aç” ile yayınlayın.')}</p></div>}
    <div className="grid">{data.forms.map(f => <article key={f.id} className="card stack" aria-label={f.name}>
      <div className="row spread"><h3>{f.name}</h3><span className="tag">{f.active ? translate('Misafire açık') : translate('Kapalı')}</span></div>
      {f.welcome && <p className="hint">{f.welcome}</p>}
      <small>{translate('{n} soru', { n: f.questions })} · {translate('{n} yanıt', { n: f.responses })}{f.unseen ? ' · ' + translate('{n} görülmemiş', { n: f.unseen }) : ''}{f.lastResponseAt ? ' · ' + translate('son yanıt') + ' ' + when(f.lastResponseAt, data.timezone ?? 'Europe/Istanbul') : ''}</small>
      <div className="row">
        <button type="button" onClick={() => open({ mode: 'edit', id: f.id })}>{translate('Düzenle')}</button>
        <button type="button" onClick={() => open({ mode: 'results', id: f.id })}>{translate('Sonuçlar')}</button>
        <button type="button" disabled={busy === f.id || (!f.active && !f.questions)} aria-pressed={f.active}
          onClick={() => void act(f.id, '/active', { active: !f.active }, f.active ? translate('Form kapatıldı; misafir standart formu görür.') : translate('Form misafire açıldı.'))}>
          {f.active ? translate('Misafire kapat') : translate('Misafire aç')}</button>
        {archiving === f.id
          ? <><button type="button" className="warn" disabled={busy === f.id} onClick={() => void act(f.id, '/archive', {}, translate('Form arşivlendi. Yanıtları korunur.'))}>{translate('Arşivlemeyi onayla')}</button>
            <button type="button" onClick={() => setArchiving('')}>{translate('Vazgeç')}</button></>
          : <button type="button" onClick={() => setArchiving(f.id)}>{translate('Arşivle')}</button>}
      </div>
    </article>)}</div>
  </section>;
}

function Translations({ label, value, onChange, multiline }: { label: string; value: Names; onChange: (v: Names) => void; multiline?: boolean }) {
  const filled = LANGS.filter(l => value[l]?.trim()).length;
  return <details><summary>{translate('{ad} çevirileri (isteğe bağlı)', { ad: label })}{filled ? ' · ' + translate('{n} dil', { n: filled }) : ''}</summary>
    <div className="stack">{LANGS.map(l => <label key={l}>{translate(LANG_LABEL[l])} — {label}
      {multiline ? <textarea lang={l} dir="auto" value={value[l] ?? ''} maxLength={500} onChange={e => onChange({ ...value, [l]: e.target.value })} />
        : <input lang={l} dir="auto" value={value[l] ?? ''} maxLength={200} onChange={e => onChange({ ...value, [l]: e.target.value })} />}</label>)}</div>
  </details>;
}

const blank = (kind: QuestionKind): DraftQuestion => ({
  key: key(), kind, label: '', i18n: {}, required: false, answers: 0,
  options: kind === 'CHOICE' ? [{ key: key(), label: '', i18n: {}, answers: 0 }, { key: key(), label: '', i18n: {}, answers: 0 }] : [],
});

export function FormEditor({ api, id, done }: { api: Client; id?: string; done: (message?: string) => void }) {
  const [loaded, setLoaded] = useState(!id);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [welcome, setWelcome] = useState('');
  const [names, setNames] = useState<{ name: Names; welcome: Names }>({ name: {}, welcome: {} });
  // i18n-ignore-next-line: formun varsayılan dili Türkçedir; misafire giden veridir.
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => id ? [] : [{ ...blank('STARS'), label: 'Genel olarak memnun kaldınız mı?', required: true }]);
  const [archived, setArchived] = useState<Detail['archived']>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return;
    let live = true;
    api.get<Detail>('/feedback-forms/' + id).then(d => {
      if (!live) return;
      setName(d.name); setWelcome(d.welcome ?? ''); setNames({ name: d.i18n?.name ?? {}, welcome: d.i18n?.welcome ?? {} }); setArchived(d.archived ?? []);
      setQuestions(d.questions.map(q => ({ key: key(), id: q.id, kind: q.kind, label: q.label, i18n: q.i18n ?? {}, required: q.required, answers: q.answers,
        options: (q.options ?? []).map(o => ({ key: key(), id: o.id, label: o.label, i18n: o.i18n ?? {}, answers: o.answers })) })));
      setLoaded(true);
    }).catch(e => { if (live) setLoadError(errorText(e)); });
    return () => { live = false; };
  }, [api, id]);
  const sort = useSortable<DraftQuestion>({ items: questions, getId: q => q.key, getLabel: q => q.label.trim() || translate(KIND_LABEL[q.kind]),
    onReorder: keys => setQuestions(qs => keys.map(k => qs.find(q => q.key === k)!)), disabled: questions.length < 2 });
  if (loadError) return <p role="alert">{loadError} <button type="button" onClick={() => done()}>{translate('Listeye dön')}</button></p>;
  if (!loaded) return <Loading />;
  const change = (k: string, patch: Partial<DraftQuestion>) => setQuestions(qs => qs.map(q => q.key === k ? { ...q, ...patch } : q));
  const move = (i: number, d: -1 | 1) => setQuestions(qs => { const next = [...qs]; [next[i], next[i + d]] = [next[i + d], next[i]]; return next; });
  function problem() {
    if (!name.trim()) return translate('Form adını yazın.');
    if (!questions.length) return translate('En az bir soru ekleyin.');
    const empty = questions.findIndex(q => !q.label.trim());
    if (empty >= 0) return translate('{n}. sorunun metnini yazın.', { n: empty + 1 });
    const choice = questions.findIndex(q => q.kind === 'CHOICE' && q.options.filter(o => o.label.trim()).length < 2);
    if (choice >= 0) return translate('{n}. soruya en az iki seçenek yazın.', { n: choice + 1 });
    return '';
  }
  async function save() {
    const p = problem();
    if (p) { setError(p); return; }
    setBusy(true); setError('');
    const body = {
      name: name.trim(), welcome: welcome.trim() || undefined, i18n: { name: cleanNames(names.name), welcome: cleanNames(names.welcome) },
      questions: questions.map(q => ({
        ...(q.id ? { id: q.id } : {}), kind: q.kind, label: q.label.trim(), i18n: cleanNames(q.i18n), required: q.required,
        ...(q.kind === 'CHOICE' ? { options: q.options.filter(o => o.label.trim()).map(o => ({ ...(o.id ? { id: o.id } : {}), label: o.label.trim(), i18n: cleanNames(o.i18n) })) } : {}),
      })),
    };
    try { await api.post('/feedback-forms' + (id ? '/' + id : ''), body); done(id ? translate('Form kaydedildi.') : translate('Form oluşturuldu. Yayınlamak için “Misafire aç”a basın.')); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <section className="stack" aria-labelledby="qr-form-editor">
    <div className="row spread"><h2 id="qr-form-editor">{id ? translate('Formu düzenle') : translate('Yeni geri bildirim formu')}</h2><button type="button" onClick={() => done()}>{translate('Vazgeç')}</button></div>
    <div className="card stack">
      <label>{translate('Form adı')}<input value={name} maxLength={80} onChange={e => setName(e.target.value)} required /></label>
      <label>{translate('Karşılama metni')}<textarea value={welcome} maxLength={500} onChange={e => setWelcome(e.target.value)} placeholder={translate('Ör. Birkaç saniyenizi ayırırsanız sevinir.')} /></label>
      <Translations label={translate('Form adı')} value={names.name} onChange={v => setNames({ ...names, name: v })} />
      <Translations label={translate('Karşılama metni')} value={names.welcome} onChange={v => setNames({ ...names, welcome: v })} multiline />
    </div>
    <h3>{translate('Sorular')}</h3>
    {!questions.length && <p>{translate('Henüz soru yok. Aşağıdan bir soru türü ekleyin.')}</p>}
    {questions.length > 1 && sort.live}
    <ol className="stack">{sort.ordered.map((q, i) => <Box component="li" key={q.key} className="card stack" {...sort.rowProps(q)} sx={draggingSx} aria-label={translate('{n}. soru', { n: i + 1 })}>
      <div className="row spread"><strong className="row">{questions.length > 1 && sort.handle(q)}{translate('{n}. soru', { n: i + 1 })} · {translate(KIND_LABEL[q.kind])}</strong>
        <div className="row">
          <button type="button" aria-label={translate('{n}. soruyu yukarı taşı', { n: i + 1 })} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
          <button type="button" aria-label={translate('{n}. soruyu aşağı taşı', { n: i + 1 })} disabled={i === questions.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button type="button" onClick={() => setQuestions(qs => qs.filter(x => x.key !== q.key))}>{q.answers ? translate('Arşive al') : translate('Soruyu kaldır')}</button>
        </div></div>
      <label>{translate('Soru türü')}<select value={q.kind} disabled={q.answers > 0} onChange={e => {
        const kind = e.target.value as QuestionKind;
        change(q.key, { kind, options: kind === 'CHOICE' && q.options.length < 2 ? blank('CHOICE').options : q.options });
      }}>{(Object.keys(KIND_LABEL) as QuestionKind[]).map(k => <option key={k} value={k}>{translate(KIND_LABEL[k])}</option>)}</select></label>
      {q.answers > 0 && <small className="hint">{translate('{n} yanıtı var; türü değişmez. Kaldırırsanız soru arşive alınır, yanıtları raporda kalır.', { n: q.answers })}</small>}
      <label>{translate('Soru metni')}<input value={q.label} maxLength={200} onChange={e => change(q.key, { label: e.target.value })} /></label>
      <label className="row"><input type="checkbox" checked={q.required} onChange={e => change(q.key, { required: e.target.checked })} /> {translate('Zorunlu')}</label>
      <Translations label={translate('Soru metni')} value={q.i18n} onChange={v => change(q.key, { i18n: v })} />
      {q.kind === 'CHOICE' && <fieldset className="stack"><legend>{translate('Seçenekler')}</legend>
        {q.options.map((o, j) => <div key={o.key} className="row">
          <input aria-label={translate('{n}. soru {m}. seçenek', { n: i + 1, m: j + 1 })} value={o.label} maxLength={80} onChange={e => change(q.key, { options: q.options.map(x => x.key === o.key ? { ...x, label: e.target.value } : x) })} />
          <button type="button" aria-label={translate('{n}. seçeneği kaldır', { n: j + 1 })} disabled={q.options.length <= 2} onClick={() => change(q.key, { options: q.options.filter(x => x.key !== o.key) })}>{translate('Kaldır')}</button>
          {o.answers > 0 && <small>{translate('{n} yanıt', { n: o.answers })}</small>}
        </div>)}
        <button type="button" disabled={q.options.length >= 12} onClick={() => change(q.key, { options: [...q.options, { key: key(), label: '', i18n: {}, answers: 0 }] })}>{translate('Seçenek ekle')}</button>
      </fieldset>}
    </Box>)}</ol>
    <div className="row" role="group" aria-label={translate('Soru ekle')}>{(Object.keys(KIND_LABEL) as QuestionKind[]).map(k =>
      <button type="button" key={k} disabled={questions.length >= 30} onClick={() => setQuestions(qs => [...qs, blank(k)])}>+ {translate(KIND_LABEL[k])}</button>)}</div>
    {!!archived.length && <details><summary>{translate('Arşivdeki sorular')} ({archived.length})</summary>
      <ul>{archived.map(a => <li key={a.id}>{a.label} · {translate('{n} yanıt', { n: a.answers })}</li>)}</ul></details>}
    {error && <p role="alert">{error}</p>}
    <div className="row"><button type="button" className="go" disabled={busy} onClick={() => void save()}>{busy ? translate('Kaydediliyor…') : translate('Kaydet')}</button></div>
  </section>;
}

function resultText(q: Result) {
  if (q.kind === 'STARS') return q.average == null ? '—' : translate('Ortalama {n}', { n: numberFormat().format(q.average) }) + ' / 5 · ' + (q.distribution ?? []).map(d => `${d.star}★ ${d.count}`).join(' · ');
  if (q.kind === 'YES_NO') return `${translate('Evet')} ${q.yes ?? 0} · ${translate('Hayır')} ${q.no ?? 0} · ${translate('Evet oranı')} ${pct(q.yesBp)}`;
  if (q.kind === 'CHOICE') return (q.options ?? []).map(o => `${o.label}: ${o.count} (${pct(o.shareBp)})`).join(' · ');
  return translate('{n} metin yanıtı', { n: q.count });
}
export function summaryTable(r: FormReport): ExportTable {
  return {
    title: `${r.form.name} ${translate('soru sonuçları')} ${r.range.from} ${r.range.to}`, subtitle: `${r.range.from} – ${r.range.to} · ${translate('{n} yanıt', { n: r.responses })}`,
    headers: [translate('Sıra'), translate('Soru'), translate('Tür'), translate('Durum'), translate('Yanıt sayısı'), translate('Sonuç')],
    rows: r.questions.map((q, i) => [i + 1, q.label, translate(KIND_LABEL[q.kind]), q.archived ? translate('Arşivde') : translate('Etkin'), q.count, resultText(q)]),
  };
}
export function answersTable(r: FormReport): ExportTable {
  return {
    title: `${r.form.name} ${translate('yanıtlar')} ${r.range.from} ${r.range.to}`, subtitle: `${r.range.from} – ${r.range.to}`,
    headers: [translate('Tarih'), translate('Masa'), ...r.questions.map(q => q.label)],
    rows: r.rows.map(row => [when(row.createdAt, r.timezone), row.table ?? '', ...r.questions.map(q => row.answers[q.id] ?? '')]),
  };
}

export function FormResults({ api, id, back }: { api: Client; id: string; back: () => void }) {
  const [period, setPeriod] = useState<{ from: string; to: string }>();
  const invalid = !!period && (!period.from || !period.to || period.from > period.to);
  const { data: r, error, refresh } = useRead<FormReport>(api, '/feedback-forms/' + id + '/report' + (period && !invalid ? '?from=' + period.from + '&to=' + period.to : ''));
  // Dönem değişirken tarih alanları yerinde kalır; sonuçlar yeni yanıtla gelir.
  const [name, setName] = useState('');
  if (r && r.form.name !== name) setName(r.form.name);
  const range = period ?? r?.range;
  if (!range) return error ? <p role="alert">{error} <button type="button" onClick={() => void refresh()}>{translate('Yeniden dene')}</button> <button type="button" onClick={back}>{translate('Listeye dön')}</button></p> : <Loading />;
  return <section className="stack" aria-labelledby="qr-form-results">
    <div className="row spread"><h2 id="qr-form-results">{name} · {translate('sonuçlar')}</h2><button type="button" onClick={back}>{translate('Listeye dön')}</button></div>
    <section className="row" aria-label={translate('Form sonuçları tarih aralığı')}>
      <label>{translate('Başlangıç')} <input type="date" value={range.from} max={range.to} onChange={e => setPeriod({ from: e.target.value, to: range.to })} /></label>
      <label>{translate('Bitiş')} <input type="date" value={range.to} min={range.from} onChange={e => setPeriod({ from: range.from, to: e.target.value })} /></label>
      {r && !invalid && <><ExportMenu table={() => summaryTable(r)} formats={['xlsx', 'csv', 'print']} disabled={!r.questions.length} label={translate('Özeti dışa aktar')} />
      <ExportMenu table={() => answersTable(r)} formats={['xlsx', 'csv']} disabled={!r.rows.length} label={translate('Yanıtları dışa aktar')} /></>}
    </section>
    {invalid && <p role="alert">{translate('Başlangıç bitişten sonra olamaz.')}</p>}
    {error && <p role="alert">{error} {!r && <button type="button" onClick={() => void refresh()}>{translate('Yeniden dene')}</button>}</p>}
    {!r && !error && !invalid && <p role="status">{translate('Seçilen tarih aralığı yükleniyor…')}</p>}
    {r && !invalid && <><p role="status">{r.range.from} – {r.range.to} · {translate('{n} yanıt', { n: r.responses })}{r.rows.length < r.responses ? ' ' + translate('(dışa aktarmada ilk {n})', { n: r.rows.length }) : ''}</p>
    {!r.responses && <p>{translate('Bu aralıkta yanıt yok.')}</p>}
    <div className="grid">{r.questions.map(q => <article key={q.id} className="card stack" aria-label={q.label}>
      <div className="row spread"><h3>{q.label}</h3>{q.archived && <span className="tag">{translate('Arşivde')}</span>}</div>
      <small>{translate(KIND_LABEL[q.kind])} · {translate('{n} yanıt', { n: q.count })}</small>
      {q.kind === 'STARS' && <>
        <p className="amount">{q.average == null ? '—' : numberFormat().format(q.average) + ' / 5'}</p>
        {q.distribution?.slice().reverse().map(d => <div key={d.star} className="row"><span>{d.star} ★</span>
          <progress value={d.count} max={Math.max(q.count, 1)} aria-label={translate('{n} yıldız: {sayi}', { n: d.star, sayi: d.count })} /><span>{d.count} · {pct(d.shareBp)}</span></div>)}
      </>}
      {q.kind === 'YES_NO' && <>
        <p className="amount">{pct(q.yesBp)}</p><small>{translate('Evet oranı')}</small>
        <p>{translate('Evet')} {q.yes ?? 0} · {translate('Hayır')} {q.no ?? 0}</p>
      </>}
      {q.kind === 'CHOICE' && q.options?.map(o => <div key={o.id} className="row"><span>{o.label}{o.archived ? ' ' + translate('(kaldırıldı)') : ''}</span>
        <progress value={o.count} max={Math.max(q.count, 1)} aria-label={`${o.label}: ${o.count}`} /><span>{o.count} · {pct(o.shareBp)}</span></div>)}
      {q.kind === 'TEXT' && <>
        <p className="amount">{q.count}</p><small>{translate('metin yanıtı')}</small>
        {!!q.latest?.length && <ul>{q.latest.map((t, i) => <li key={i}><small>{when(t.createdAt, r.timezone)}</small> {t.text}</li>)}</ul>}
      </>}
    </article>)}</div>
    <FormAnswers api={api} id={id} report={r} refresh={refresh} /></>}
  </section>;
}

const PAGE = 50;
/** Yanıtlar tek tek: kimin gördüğü yazar, görülmemişler süzülür. */
function FormAnswers({ api, id, report, refresh }: { api: Client; id: string; report: FormReport; refresh: () => Promise<unknown> }) {
  const [unseenOnly, setUnseenOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const waiting = useRead<FormReport>(api, unseenOnly ? `/feedback-forms/${id}/report?from=${report.range.from}&to=${report.range.to}&seen=false` : null);
  const seen = useSeen(api, () => Promise.all([refresh(), waiting.refresh()]));
  const source = unseenOnly ? waiting.data : report;
  if (!report.responses) return null;
  const rows = source?.rows ?? [];
  // Birlikte işaretleme yalnız ekrana gelen yanıtlar içindir; altta kalan okunmadan görüldü olmasın.
  const shown = rows.slice(0, limit);
  const pick = (only: boolean) => { setUnseenOnly(only); setLimit(PAGE); };
  return <section className="card stack" aria-labelledby="qr-form-answers">
    <h3 id="qr-form-answers">{translate('Tek tek yanıtlar')}</h3>
    {report.unseen !== undefined && <div className="row" role="group" aria-label={translate('Yanıt süzgeci')}>
      <button type="button" aria-pressed={!unseenOnly} onClick={() => pick(false)}>{translate('Tümü')}</button>
      <button type="button" aria-pressed={unseenOnly} onClick={() => pick(true)}>{translate('Görülmemiş ({n})', { n: report.unseen })}</button>
      <SeenAll rows={shown} asOf={source?.asOf} seen={seen} />
    </div>}
    {seen.message}
    {unseenOnly && waiting.error && <p role="alert">{waiting.error}</p>}
    {!source && !waiting.error && <p role="status">{translate('Yanıtlar yükleniyor…')}</p>}
    {source && !rows.length && <p>{translate('Bu süzgece uyan yanıt yok.')}</p>}
    {shown.map(row => <article key={row.id} className="rule">
      <small>{when(row.createdAt, report.timezone)}{row.table ? ' · ' + translate('Masa') + ' ' + row.table : ''}</small>
      {report.questions.filter(q => row.answers[q.id]).map(q => <p key={q.id}>{q.label}: <span>{q.kind === 'STARS' ? row.answers[q.id] + ' / 5 ★' : q.kind === 'YES_NO' ? (row.answers[q.id] === 'Evet' ? translate('Evet') : translate('Hayır')) : row.answers[q.id]}</span></p>)}
      <SeenLine id={row.id} entry={row} timezone={report.timezone} asOf={source?.asOf} seen={seen} />
    </article>)}
    {rows.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)}>{translate('{n} yanıt daha göster', { n: Math.min(PAGE, rows.length - limit) })}</button>}
  </section>;
}
