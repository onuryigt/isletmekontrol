import { useRef, useState } from 'react';
import { Loading } from '../../../components/common';
import { fmtMoney } from '../../../lib/format';
import { useRead } from './shared';
import { parseStatement } from './statement';
import { bridgeChannels, type Client, type Panel, type Platform } from './types';

const template = 'Sipariş No;Tutar;Durum\nABC-1;120,50;Aktif\nABC-2;0,00;İptal';
const issues = {
  MISSING: 'Sipariş kasada bulunamadı.',
  WAITING: 'Sunucuda bekliyor. Kasa siparişi henüz almadı.',
  CONFLICT: 'Aynı numarada farklı sipariş bilgileri var.',
  TOTAL: 'Sipariş tutarları farklı.',
  MISSED_CANCEL: 'Platformdaki iptal kasada görünmüyor.',
  LOCAL_CANCEL: 'Kasada iptal edilmiş, platform raporunda aktif.',
  CANCEL_PENDING: 'Platform iptali alındı. Kasadaki işlem henüz kapanmadı.',
  REVIEW_REFUND: 'Ödemeyi ve iade durumunu kontrol edin.',
  STOP_ONLY: 'İptal siparişten önce kaydedildi. Adisyon açılmadı.',
};
type StatementRow = ReturnType<typeof parseStatement>[number];
type ResultRow = StatementRow & { localTotal: number | null; issues: (keyof typeof issues)[] };
type Props = { api: Client; branchId: string };
const needsReview = (row: ResultRow) => row.issues.some(code => code !== 'STOP_ONLY');

// Only show a complete, one-to-one response to this exact comparison.
function verified(rows: ResultRow[], submitted: StatementRow[]) {
  if (!Array.isArray(rows) || rows.length !== submitted.length) return false;
  const input = new Map(submitted.map(row => [row.externalId, row]));
  for (const row of rows) {
    const original = input.get(row?.externalId);
    if (!original || original.total !== row.total || original.cancelled !== row.cancelled ||
        !Array.isArray(row.issues) || !row.issues.every(code => typeof code === 'string' && Object.hasOwn(issues, code)) ||
        (row.localTotal === null ? !row.issues.length : !Number.isSafeInteger(row.localTotal) || row.localTotal < 0) ||
        (row.issues.includes('STOP_ONLY') && (!row.cancelled || row.localTotal !== null))) return false;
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
  if (error) return <div className="card warn row" role="alert">Platformlar alınamadı.
    <button onClick={() => void refresh()}>Yeniden dene</button></div>;
  if (!data) return <Loading />;
  const connections = data.platforms.filter(c => bridgeChannels.includes(c.platform) && c.configured && c.remoteBranch?.trim());
  const selected = connections.find(c => c.platform === platform) ?? connections[0];
  return <section className="stack" aria-labelledby="reconcile-title">
    <div>
      <h2 id="reconcile-title">Sipariş karşılaştırma</h2>
      <p className="hint">Yalnızca yapıştırdığınız satırlar kontrol edilir. Listede olmayan siparişler taranmaz.
        Bu işlem siparişleri, tahsilatları veya iadeleri değiştirmez.</p>
    </div>
    {!selected ? <p className="card">Bu şubede yapılandırılmış yemek platformu yok. Teslimat ayarlarını kontrol edin.</p> :
      <div className="stack card">
        <div className="grid">
          <label>Yemek platformu
            <select value={selected.platform} onChange={e => setPlatform(e.target.value)}>
              {connections.map(c => <option key={c.platform} value={c.platform}>{data.labels[c.platform] ?? c.platform}</option>)}
            </select>
          </label>
          <div>Platform şube kodu<br /><strong>{selected.remoteBranch}</strong></div>
        </div>
        <Comparison key={JSON.stringify([selected.platform, selected.remoteBranch])} api={api} channel={selected} />
      </div>}
  </section>;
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
      setMessage(e instanceof Error ? e.message : 'CSV biçimini kontrol edin.');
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
      if (current === generation.current) setMessage('Karşılaştırma doğrulanamadı. Şube ve platform seçimini kontrol edip tekrar deneyin.');
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return <>
    <div className="grid">
      <label>Platform raporu (CSV)
        <textarea rows={6} aria-describedby="csv-hint" autoComplete="off" spellCheck={false}
          style={{ resize: 'vertical', width: '100%' }} value={text} onChange={e => edit(e.target.value)} />
      </label>
      <div>
        <h3>Örnek şablon</h3>
        <pre className="p7-admin__notice" style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{template}</pre>
        <p className="hint">Tutar, siparişin ilk tutarıdır (TL). İptal edilen siparişlerde de ilk tutarı yazın.
          Sütunları noktalı virgül veya sekmeyle ayırın.</p>
      </div>
    </div>
    <p className="hint" id="csv-hint">Başlıkla birlikte en çok 500 sipariş yapıştırın. Yalnızca sipariş numarası, ilk tutar ve durum gerekli.
      Müşteri adı, telefon, adres veya başka sütun eklemeyin.</p>
    {message && <p className="card warn" role="alert">{message}</p>}
    <div className="row">
      <button type="button" className="go" disabled={busy || !text.trim()} onClick={() => void compare()}>
        {busy ? 'Karşılaştırılıyor…' : 'Siparişleri karşılaştır'}
      </button>
      {text && <button type="button" onClick={() => edit('')}>Raporu temizle</button>}
    </div>
    {result && <Results rows={result} />}
  </>;
}

function Results({ rows }: { rows: ResultRow[] }) {
  const [reviewOnly, setReviewOnly] = useState(false);
  const review = rows.filter(needsReview);
  const matched = rows.filter(r => !r.issues.length).length;
  const stopped = rows.length - review.length - matched;
  return <div className="stack rule">
    <h3>Karşılaştırma sonucu</h3>
    <div className="row" role="status">
      <strong>{rows.length} satır kontrol edildi</strong>
      <span>{matched} eşleşti</span>
      <span className={review.length ? 'band warn' : undefined}>{review.length} inceleme gerekli</span>
      <span>{stopped} iptal kaydı</span>
    </div>
    {!!stopped && <p className="hint">İptal kaydı sayısı, adisyon açılmadan önce gelen iptalleri gösterir.</p>}
    {!!review.length && <label><input type="checkbox" checked={reviewOnly} onChange={e => setReviewOnly(e.target.checked)} />
      Yalnızca inceleme gerekenleri göster</label>}
    <ul className="stack scroll" aria-label="Karşılaştırılan siparişler" style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '54dvh' }}>
      {(reviewOnly ? review : rows).map(row => <li key={row.externalId} className="rule">
        <div className="row spread">
          <strong style={{ overflowWrap: 'anywhere' }}><bdi>{row.externalId}</bdi> · {row.cancelled ? 'İptal' : 'Aktif'}</strong>
          <span>Platform · {fmtMoney(row.total)} / Kasa · {row.localTotal === null ? '—' : fmtMoney(row.localTotal)}</span>
        </div>
        {!row.issues.length ? <span>Eşleşti</span> : row.issues.map(code =>
          <p key={code} style={{ color: code === 'STOP_ONLY' ? 'var(--sub)' : 'var(--crit)' }}>{issues[code]}</p>)}
      </li>)}
    </ul>
  </div>;
}
