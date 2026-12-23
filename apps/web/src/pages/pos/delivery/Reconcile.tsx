import { useRef, useState } from 'react';
import { Loading } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { t, tx } from '../../../i18n';
import { useRead } from './shared';
import { Settlement } from './Settlement';
import { parseStatement } from './statement';
import { bridgeChannels, type Client, type Panel, type Platform } from './types';

// i18n-ignore-next-line: ayrıştırıcının tanıdığı dosya biçimi
const template = 'Sipariş No;Tutar;Durum\nABC-1;120,50;Aktif\nABC-2;0,00;İptal';
const issues = {
  MISSING: tx('Sipariş kasada bulunamadı.'),
  WAITING: tx('Sunucuda bekliyor. Kasa siparişi henüz almadı.'),
  CONFLICT: tx('Aynı numarada farklı sipariş bilgileri var.'),
  TOTAL: tx('Sipariş tutarları farklı.'),
  MISSED_CANCEL: tx('Platformdaki iptal kasada görünmüyor.'),
  LOCAL_CANCEL: tx('Kasada iptal edilmiş, platform raporunda aktif.'),
  CANCEL_PENDING: tx('Platform iptali alındı. Kasadaki işlem henüz kapanmadı.'),
  REVIEW_REFUND: tx('Ödemeyi ve iade durumunu kontrol edin.'),
  STOP_ONLY: tx('İptal siparişten önce kaydedildi. Adisyon açılmadı.'),
};
type StatementRow = ReturnType<typeof parseStatement>[number];
type ResultRow = StatementRow & { localTotal: number | null; issues: (keyof typeof issues)[] };
type HistoryReport = {
  day: string; timezone: string; remoteBranch: string; platform: string;
  count: number; rows: ResultRow[]; localOnly: string[];
};
type Props = { api: Client; branchId: string };
const needsReview = (row: ResultRow) => row.issues.some(code => code !== 'STOP_ONLY');

// Only show a complete, one-to-one response to this exact comparison.
function validReference(id: unknown): id is string {
  return typeof id === 'string' && !!id && id.trim() === id && [...id].length <= 100 &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u.test(id);
}
function validId(id: unknown): id is string {
  return validReference(id) && !/[;"]/.test(id);
}
function validRow(row: ResultRow) {
  return row && validId(row.externalId) && Number.isSafeInteger(row.total) && row.total >= 0 && row.total <= 2147483647 &&
    typeof row.cancelled === 'boolean' && Array.isArray(row.issues) &&
    row.issues.every(code => typeof code === 'string' && Object.hasOwn(issues, code)) &&
    new Set(row.issues).size === row.issues.length &&
    (row.localTotal === null ? row.issues.length > 0 : Number.isSafeInteger(row.localTotal) && row.localTotal >= 0 &&
      (row.localTotal === row.total || row.issues.includes('TOTAL'))) &&
    (!row.issues.includes('STOP_ONLY') || (row.cancelled && row.localTotal === null));
}

function validHistory(data: HistoryReport, day: string, channel: Platform) {
  if (!data || data.day !== day || data.platform !== channel.platform || data.remoteBranch !== channel.remoteBranch ||
      typeof data.timezone !== 'string' || !data.timezone.trim() ||
      !Array.isArray(data.rows) || data.rows.length !== data.count || data.count > 500 || !data.rows.every(validRow) ||
      !Array.isArray(data.localOnly) || data.localOnly.length > 500 || !data.localOnly.every(validId)) return false;
  const ids = [...data.rows.map(row => row.externalId), ...data.localOnly];
  if (new Set(ids).size !== ids.length) return false;
  try { new Intl.DateTimeFormat('tr-TR', { timeZone: data.timezone }); } catch { return false; }
  return true;
}

function verified(rows: ResultRow[], submitted: StatementRow[]) {
  if (!Array.isArray(rows) || rows.length !== submitted.length) return false;
  const input = new Map(submitted.map(row => [row.externalId, row]));
  for (const row of rows) {
    const original = input.get(row?.externalId);
    if (!original || !validRow(row) || original.total !== row.total || original.cancelled !== row.cancelled) return false;
    input.delete(row.externalId);
  }
  return !input.size;
}

export function Reconcile({ api, branchId }: Props) {
  return <ReportInput key={branchId} api={api} />;
}

function ReportInput({ api }: { api: Client }) {
  const { data, error, refresh } = useRead<Panel>(api, '');
  const [platform, setPlatform] = useState('');
  if (error) return <div className="card warn row" role="alert">{t('Platformlar alınamadı.')}
    <button onClick={() => void refresh()}>{t('Yeniden dene')}</button></div>;
  if (!data) return <Loading />;
  const connections = data.platforms.filter(c => bridgeChannels.includes(c.platform) && c.configured && c.remoteBranch?.trim());
  const selected = connections.find(c => c.platform === platform) ?? connections[0];
  return <section className="stack" aria-labelledby="reconcile-title" data-tour="f-siparis-karsilastir">
    <div>
      <h2 id="reconcile-title">{t('Sipariş karşılaştırma')}</h2>
      <p className="hint">{t('Bu işlem siparişleri, tahsilatları veya iadeleri değiştirmez.')}</p>
    </div>
    {!selected ? <p className="card">{t('Bu şubede yapılandırılmış yemek platformu yok. Teslimat ayarlarını kontrol edin.')}</p> :
      <div className="stack card">
        <div className="grid" data-tour="f-siparis-karsilastir-platform">
          <label>{t('Yemek platformu')}
            <select value={selected.platform} onChange={e => setPlatform(e.target.value)}>
              {connections.map(c => <option key={c.platform} value={c.platform}>{t(data.labels[c.platform] ?? c.platform)}</option>)}
            </select>
          </label>
          <div>{t('Platform şube kodu')}<br /><strong>{selected.remoteBranch}</strong></div>
        </div>
        <CompareMode key={JSON.stringify([selected.platform, selected.remoteBranch])} api={api} channel={selected}
          bridgeAvailable={data.bridgeMode === true && selected.driver === 'bridge'} />
      </div>}
  </section>;
}

function CompareMode({ api, channel, bridgeAvailable }: { api: Client; channel: Platform; bridgeAvailable: boolean }) {
  const [mode, setMode] = useState<'csv' | 'daily' | 'settlement' | 'refunds'>('csv');
  return <>
    <div role="group" aria-label={t('Karşılaştırma yöntemi')} className="row" data-tour="f-siparis-karsilastir-yontem">
      <button type="button" aria-pressed={mode === 'csv'} onClick={() => setMode('csv')}>{t('CSV ile karşılaştır')}</button>
      {bridgeAvailable && <button type="button" aria-pressed={mode === 'daily'} disabled={!channel.enabled}
        onClick={() => setMode('daily')}>{t('Günlük rapor')}</button>}
      <button type="button" aria-pressed={mode === 'settlement'} onClick={() => setMode('settlement')}>{t('Hakediş kontrolü')}</button>
      {bridgeAvailable && <button type="button" aria-pressed={mode === 'refunds'} disabled={!channel.enabled}
        onClick={() => setMode('refunds')}>{t('İade kontrolü')}</button>}
    </div>
    {bridgeAvailable && !channel.enabled && <p className="hint">{t('Günlük rapor ve iade kontrolü için teslimat ayarlarından bu kanalı etkinleştirin.')}</p>}
    {mode === 'csv' && <Comparison api={api} channel={channel} />}
    {mode === 'settlement' && <Settlement api={api} channel={channel} />}
    {mode === 'daily' && bridgeAvailable && channel.enabled && <DailyReport api={api} channel={channel} />}
    {mode === 'refunds' && bridgeAvailable && channel.enabled && <Refunds api={api} channel={channel} />}
  </>;
}

function DailyReport({ api, channel }: { api: Client; channel: Platform }) {
  const [day, setDay] = useState('');
  const [result, setResult] = useState<HistoryReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
  async function compareDay() {
    if (!validDay || busy) return;
    setResult(undefined);
    setError(false);
    setBusy(true);
    const current = ++generation.current;
    try {
      const data = await api.post<HistoryReport>('/history/' + channel.platform, { remoteBranch: channel.remoteBranch, day });
      if (current !== generation.current) return;
      if (!validHistory(data, day, channel)) throw Error();
      setResult(data);
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return <>
    <p className="p7-admin__notice">{t('Test bağlantısı üzerinden şubenin yerel saatine göre tek gün sorgulanır. Bugünü veya geçmiş bir günü seçin. En fazla 500 platform siparişi karşılaştırılabilir. Sonuçlar ödeme veya iade kanıtı değildir.')}</p>
    <div className="row" style={{ alignItems: 'end' }}>
      <label>{t('Şube günü')}
        <input type="date" value={day} onChange={event => {
          generation.current++;
          setDay(event.target.value);
          setResult(undefined);
          setBusy(false);
          setError(false);
        }} />
      </label>
      <button type="button" className="go" disabled={!validDay || busy} onClick={() => void compareDay()}>
        {busy ? t('Gün sorgulanıyor…') : t('Günü karşılaştır')}
      </button>
    </div>
    {error && <p className="card warn" role="alert">{t('Günlük rapor doğrulanamadı. Test bağlantısını, mağazayı ve tarihi kontrol edin. Şubenin yerel saatine göre gelecek günler sorgulanamaz. Rapor 500 siparişi aşıyorsa CSV ile bölümler halinde karşılaştırın.')}</p>}
    {result && <>
      <p>{t('Şube günü')} · {result.day} · {result.timezone}</p>
      {!result.count && <p className="card warn" role="status">{t('Platform bu gün için sipariş döndürmedi. Şube ve tarihi kontrol edin.')}</p>}
      {!!result.localOnly.length && <section className="stack card warn" aria-label={t('Yalnız kasada görünenler')}>
        <h3>{t('Yalnız kasada görünenler')} · {result.localOnly.length}</h3>
        <p>{t('Bu siparişleri ayrıca inceleyin. Kasaya geç ulaşan bir sipariş platformda önceki veya sonraki gün görünebilir. Eksik saymadan önce komşu günleri kontrol edin.')}</p>
        <ul className="scroll" style={{ margin: 0, maxHeight: '30dvh', overflowWrap: 'anywhere' }}>
          {result.localOnly.map(id => <li key={id}><bdi>{id}</bdi></li>)}
        </ul>
      </section>}
      {!!result.count && <Results rows={result.rows} daily />}
    </>}
  </>;
}

function Comparison({ api, channel }: { api: Client; channel: Platform }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<ResultRow[]>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  function edit(value: string) {
    generation.current++;
    setText(value);
    setMessage('');
    setResult(undefined);
    setBusy(false);
  }
  async function compare() {
    if (!text.trim() || busy) return;
    setMessage('');
    setResult(undefined);
    let rows: StatementRow[];
    try {
      rows = parseStatement(text).map(({ externalId, total, cancelled }) => ({ externalId, total, cancelled }));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : t('CSV biçimini kontrol edin.'));
      return;
    }
    const current = ++generation.current;
    setBusy(true);
    try {
      const report = await api.post<{ rows: ResultRow[] }>('/reconcile/' + channel.platform, { remoteBranch: channel.remoteBranch, rows });
      if (current !== generation.current) return;
      if (!verified(report?.rows, rows)) throw Error();
      setResult(report.rows);
    } catch {
      if (current === generation.current) setMessage(t('Karşılaştırma doğrulanamadı. Şube ve platform seçimini kontrol edip tekrar deneyin.'));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return <>
    <p className="hint">{t('Yalnızca yapıştırdığınız satırlar kontrol edilir. Listede olmayan siparişler taranmaz.')}</p>
    <div className="grid">
      <label>{t('Platform raporu (CSV)')}
        <textarea rows={6} aria-describedby="csv-hint" autoComplete="off" spellCheck={false}
          style={{ resize: 'vertical', width: '100%' }} value={text} onChange={e => edit(e.target.value)} />
      </label>
      <div>
        <h3>{t('Örnek şablon')}</h3>
        <pre className="p7-admin__notice" style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{template}</pre>
        <p className="hint">{t('Tutar, siparişin ilk tutarıdır (TL). İptal edilen siparişlerde de ilk tutarı yazın. Sütunları noktalı virgül veya sekmeyle ayırın.')}</p>
      </div>
    </div>
    <p className="hint" id="csv-hint">{t('Başlıkla birlikte en çok 500 sipariş yapıştırın. Yalnızca sipariş numarası, ilk tutar ve durum gerekli. Müşteri adı, telefon, adres veya başka sütun eklemeyin.')}</p>
    {message && <p className="card warn" role="alert">{message}</p>}
    <div className="row">
      <button type="button" className="go" disabled={busy || !text.trim()} onClick={() => void compare()}>
        {busy ? t('Karşılaştırılıyor…') : t('Siparişleri karşılaştır')}
      </button>
      {text && <button type="button" onClick={() => edit('')}>{t('Raporu temizle')}</button>}
    </div>
    {result && <Results rows={result} />}
  </>;
}

function Results({ rows, daily }: { rows: ResultRow[]; daily?: boolean }) {
  const [reviewOnly, setReviewOnly] = useState(false);
  const review = rows.filter(needsReview);
  const matched = rows.filter(r => !r.issues.length).length;
  const stopped = rows.length - review.length - matched;
  return <div className="stack rule">
    <h3>{daily ? t('Platform satırlarının karşılaştırması') : t('Karşılaştırma sonucu')}</h3>
    <div className="row" role="status">
      <strong>{t('{n} satır kontrol edildi', { n: rows.length })}</strong>
      <span>{t('{n} eşleşti', { n: matched })}</span>
      <span className={review.length ? 'band warn' : undefined}>{t('{n} inceleme gerekli', { n: review.length })}</span>
      <span>{t('{n} iptal kaydı', { n: stopped })}</span>
    </div>
    {!!stopped && <p className="hint">{t('İptal kaydı sayısı, adisyon açılmadan önce gelen iptalleri gösterir.')}</p>}
    {!!review.length && <label><input type="checkbox" checked={reviewOnly} onChange={e => setReviewOnly(e.target.checked)} />
      {t('Yalnızca inceleme gerekenleri göster')}</label>}
    <ul className="stack scroll" aria-label={t('Karşılaştırılan siparişler')} style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '54dvh' }}>
      {(reviewOnly ? review : rows).map(row => <li key={row.externalId} className="rule">
        <div className="row spread">
          <strong style={{ overflowWrap: 'anywhere' }}><bdi>{row.externalId}</bdi> · {row.cancelled ? t('İptal|durum') : t('Aktif')}</strong>
          <span>{t('Platform')} · {fmtMoney(row.total)} / {t('Kasa')} · {row.localTotal === null ? '—' : fmtMoney(row.localTotal)}</span>
        </div>
        {!row.issues.length ? <span>{t('Eşleşti')}</span> : row.issues.map(code =>
          <p key={code} style={{ color: code === 'STOP_ONLY' ? 'var(--sub)' : 'var(--crit)' }}>{t(issues[code])}</p>)}
      </li>)}
    </ul>
  </div>;
}

const refundStates = { PENDING: tx('Bekliyor'), SUCCEEDED: tx('Başarılı bildirildi'), FAILED: tx('Başarısız') };
type RefundReport = {
  platform: string; remoteBranch: string; externalId: string;
  localTotal: number; localRefund: number; succeeded: number; pending: number; difference: number;
  refunds: { reference: string; amount: number; state: keyof typeof refundStates }[];
  fiscalVerified: false; bankVerified: false;
};

const refundKeys = new Set(['platform', 'remoteBranch', 'externalId', 'localTotal', 'localRefund', 'succeeded',
  'pending', 'difference', 'refunds', 'fiscalVerified', 'bankVerified']);
const refundLineKeys = new Set(['reference', 'amount', 'state']);

function validRefunds(data: RefundReport, channel: Platform, externalId: string) {
  if (!data || Object.keys(data).some(k => !refundKeys.has(k)) || data.externalId !== externalId || data.platform !== channel.platform ||
      data.remoteBranch !== channel.remoteBranch || data.fiscalVerified !== false || data.bankVerified !== false ||
      !Array.isArray(data.refunds) || data.refunds.length > 100 ||
      ![data.localTotal, data.localRefund, data.pending, data.succeeded].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647) ||
      data.localRefund > data.localTotal || data.succeeded + data.pending > data.localTotal ||
      data.difference !== data.succeeded - data.localRefund) return false;
  let succeeded = 0;
  let pending = 0;
  const references = new Set<string>();
  for (const refund of data.refunds) {
    if (!refund || Object.keys(refund).some(k => !refundLineKeys.has(k)) || !validReference(refund.reference) || references.has(refund.reference) ||
        !Number.isSafeInteger(refund.amount) || refund.amount <= 0 ||
        typeof refund.state !== 'string' || !Object.hasOwn(refundStates, refund.state)) return false;
    references.add(refund.reference);
    if (refund.state === 'SUCCEEDED') succeeded += refund.amount;
    if (refund.state === 'PENDING') pending += refund.amount;
  }
  return succeeded === data.succeeded && pending === data.pending;
}

function Refunds({ api, channel }: { api: Client; channel: Platform }) {
  const [externalId, setExternalId] = useState('');
  const [result, setResult] = useState<RefundReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  async function compare() {
    if (!validId(externalId) || busy) return;
    setResult(undefined);
    setBusy(true);
    setError(false);
    const current = ++generation.current;
    try {
      const report = await api.post<RefundReport>('/refunds/' + channel.platform, { externalId, remoteBranch: channel.remoteBranch });
      if (current !== generation.current) return;
      if (!validRefunds(report, channel, externalId)) throw Error();
      setResult(report);
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return <>
    <p className="hint">{t('Test bağlantısı üzerinden tek siparişin iade kayıtlarını okur. İade başlatmaz. Banka hareketleri ve mali belgeler doğrulanmaz.')}</p>
    <div className="row" style={{ alignItems: 'end' }}>
      <label>{t('Sipariş numarası')}
        <input value={externalId} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={e => {
          generation.current++;
          setExternalId(e.target.value);
          setBusy(false);
          setError(false);
          setResult(undefined);
        }} />
      </label>
      <button type="button" className="go" disabled={busy || !validId(externalId)} onClick={() => void compare()}>
        {busy ? t('İadeler sorgulanıyor…') : t('İadeleri sorgula')}
      </button>
    </div>
    {externalId && !validId(externalId) && <p role="alert">{t('Geçerli bir sipariş numarası girin. En fazla 100 karakter kullanın. Başında veya sonunda boşluk bırakmayın.')}</p>}
    {error && <p className="card warn" role="alert">{t('İade kayıtları karşılaştırılamadı. Sipariş numarasını, şubeyi ve test bağlantısını kontrol edin. En fazla 100 iade kaydı sorgulanabilir.')}</p>}
    {result && <div className="stack rule">
      <h3>{t('İade karşılaştırması')}</h3>
      <div className="row" role="status">
        <span>{t('Sipariş tutarı')} · {fmtMoney(result.localTotal)}</span>
        <span>{t('Kasadaki iade')} · {fmtMoney(result.localRefund)}</span>
        <span>{t('Platformun başarılı bildirdiği')} · {fmtMoney(result.succeeded)}</span>
        <span>{t('Bekleyen')} · {fmtMoney(result.pending)}</span>
        <strong className={result.difference ? 'band warn' : undefined}>{t('İade farkı')} · {fmtMoney(result.difference)}</strong>
      </div>
      <p className="hint">{t('Fark, platformun başarılı bildirdiği tutardan kasa iadesi çıkarılarak hesaplanır. Bekleyen ve başarısız işlemler farka dahil edilmez.')}</p>
      {!result.refunds.length && <p className="card warn">{t('Platform bu sipariş için iade kaydı döndürmedi.')}</p>}
      {(result.difference !== 0 || result.refunds.some(r => r.state !== 'SUCCEEDED')) &&
        <p className="card warn">{t('İade kayıtlarını inceleyin. Yeni işlem yapmadan önce platformu, bankayı ve mali belgeleri kontrol edin.')}</p>}
      {!!result.refunds.length && <ul className="stack scroll" aria-label={t('Platform iade kayıtları')}
        style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '48dvh' }}>
        {result.refunds.map(refund => <li key={refund.reference} className="row rule spread">
          <bdi style={{ overflowWrap: 'anywhere' }}>{refund.reference}</bdi>
          <span className={refund.state === 'SUCCEEDED' ? undefined : 'band warn'}>{t(refundStates[refund.state])}</span>
          <strong>{fmtMoney(refund.amount)}</strong>
        </li>)}
      </ul>}
    </div>}
  </>;
}
