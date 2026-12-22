import { useRef, useState } from 'react';
import { fmtMoney } from '../../../lib/format';
import { parseSettlement } from './statement';
import type { Client, Platform } from './types';

const template = 'Sipariş No;Brüt;İade;Komisyon;Kesinti;Hakediş\nABC-1;120,50;20,50;10;2;88\nABC-2;50;50;0;5;-5';
const issues = {
  MISSING: 'Sipariş kasada bulunamadı.',
  NOT_ONLINE: 'Bu siparişte tahsilatı platform yapmamış.',
  OPEN: 'Sipariş henüz kapanmadı.',
  CANCELLED: 'Sipariş iptal edilmiş. İade durumunu kontrol edin.',
  GROSS: 'Brüt tutar kasadan farklı.',
  REFUND: 'İade tutarı kasadan farklı.',
  COMMISSION: 'Komisyon, kasa tahmininden farklı.',
  NET: 'Hakediş, rapordaki tutarlarla hesaplanan netten farklı.',
  CONFLICT: 'Aynı sipariş numarasında çelişen kayıt var.',
};
type Input = ReturnType<typeof parseSettlement>[number];
type Row = Input & {
  localGross: number | null; localRefund: number | null; estimatedCommission: number | null; rateMissing?: boolean; receiptConflict?: boolean;
  calculatedNet: number; issues: (keyof typeof issues)[];
};
const columns = ['gross', 'refund', 'commission', 'deductions', 'net'] as const;
const titles = ['Brüt', 'İade', 'Komisyon', 'Kesinti', 'Hakediş'];
const partial = (row: Row) => (row.refund > 0 && row.refund < row.gross) ||
  (row.localRefund !== null && row.localGross !== null && row.localRefund > 0 && row.localRefund < row.localGross);
const negative = (row: Row) => row.net < 0 || row.calculatedNet < 0;
const needsReview = (row: Row) => row.issues.length > 0 || partial(row) || negative(row);
const amount = (value: number | null) => value === null ? '—' : fmtMoney(value);
const validAmount = (value: number | null) => value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 2147483647);

function verified(rows: Row[], submitted: Input[]) {
  if (!Array.isArray(rows) || !rows.length || rows.length !== submitted.length) return false;
  const inputs = new Map(submitted.map(row => [row.externalId, row]));
  for (const row of rows) {
    const source = inputs.get(row?.externalId);
    if (!source || columns.some(key => source[key] !== row[key]) ||
        ![row.localGross, row.localRefund, row.estimatedCommission].every(validAmount) ||
        !Array.isArray(row.issues) || !row.issues.every(code => typeof code === 'string' && Object.hasOwn(issues, code)) ||
        (row.receiptConflict !== undefined && (typeof row.receiptConflict !== 'boolean' ||
          (row.receiptConflict && !row.issues.includes('CONFLICT')))) ||
        (row.rateMissing !== undefined && (row.rateMissing !== true || row.estimatedCommission !== null ||
          row.localGross === null || !row.issues.includes('CONFLICT'))) ||
        new Set(row.issues).size !== row.issues.length ||
        row.calculatedNet !== row.gross - row.refund - row.commission - row.deductions ||
        (row.calculatedNet !== row.net && !row.issues.includes('NET')) ||
        (!row.issues.length && (row.localGross !== row.gross || row.localRefund !== row.refund ||
          row.estimatedCommission !== row.commission))) return false;
    inputs.delete(row.externalId);
  }
  return !inputs.size;
}

export function Settlement({ api, channel }: { api: Client; channel: Platform }) {
  const [text, setText] = useState('');
  const [result, setResult] = useState<Row[]>();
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
    let rows: Input[];
    try {
      rows = parseSettlement(text).map(({ externalId, gross, refund, commission, deductions, net }) =>
        ({ externalId, gross, refund, commission, deductions, net }));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'CSV biçimini kontrol edin.');
      return;
    }
    const current = ++generation.current;
    setBusy(true);
    try {
      const report = await api.post<{ rows: Row[] }>('/settlement/' + channel.platform, { remoteBranch: channel.remoteBranch, rows });
      if (generation.current !== current) return;
      if (!verified(report?.rows, rows)) throw Error();
      setResult(report.rows);
    } catch {
      if (generation.current === current) setMessage('Hakediş raporu doğrulanamadı. Şubeyi ve platformu kontrol edip yeniden deneyin.');
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }
  return <>
    <p className="hint">Yalnızca platformun çevrimiçi tahsil ettiği siparişleri ekleyin. Her sipariş için ilk brüt tutarı ve
      bugüne kadarki toplam iade, komisyon, diğer kesinti ve hakedişi tek satırda yazın.</p>
    <div className="grid">
      <label>Hakediş raporu (CSV)
        <textarea rows={6} aria-describedby="settlement-hint" autoComplete="off" spellCheck={false}
          style={{ resize: 'vertical', width: '100%' }} value={text} onChange={e => edit(e.target.value)} />
      </label>
      <div>
        <h3>Örnek şablon</h3>
        <pre className="p7-admin__notice" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14 }}>{template}</pre>
        <p className="hint">Tutarları TL olarak yazın. Kuruş için virgül kullanın. Yalnızca hakediş negatif olabilir.</p>
      </div>
    </div>
    <p className="hint" id="settlement-hint">En fazla 500 sipariş ekleyin. Müşteri bilgisi, banka bilgisi veya fazladan sütun eklemeyin.
      Sadece bu satırlar kontrol edilir. Sonuç banka ödeme kanıtı değildir.</p>
    {message && <p className="card warn" role="alert">{message}</p>}
    <div className="row">
      <button type="button" className="go" disabled={busy || !text.trim()} onClick={() => void compare()}>
        {busy ? 'Hakediş karşılaştırılıyor…' : 'Hakedişi karşılaştır'}
      </button>
      {text && <button type="button" onClick={() => edit('')}>Raporu temizle</button>}
    </div>
    {result && <SettlementResult rows={result} />}
  </>;
}

function SettlementResult({ rows }: { rows: Row[] }) {
  const [reviewOnly, setReviewOnly] = useState(false);
  const review = rows.filter(needsReview);
  const sum = (key: typeof columns[number] | 'calculatedNet') => rows.reduce((total, row) => total + row[key], 0);
  return <div className="stack rule">
    <h3>Hakediş karşılaştırması</h3>
    <div className="row" role="status">
      <strong>{rows.length} satır kontrol edildi</strong>
      <span className={review.length ? 'band warn' : undefined}>{review.length} inceleme gerekli</span>
      <span>{rows.filter(partial).length} kısmi iade</span>
    </div>
    <div className="row" aria-label="Rapor toplamları">
      {columns.map((key, i) => <span key={key}>{titles[i]} · {fmtMoney(sum(key))}</span>)}
      <strong>Hesaplanan net · {fmtMoney(sum('calculatedNet'))}</strong>
    </div>
    <p className="hint">Net tutar, rapordaki brütten iade, komisyon ve diğer kesintiler çıkarılarak hesaplanır.
      Diğer kesintiler yalnızca rapordan alınır ve bağımsız olarak doğrulanmaz. Kasa komisyon tahmini, sipariş anındaki oranı kasadaki iade sonrası tutara uygular.</p>
    {!!review.length && <label><input type="checkbox" checked={reviewOnly} onChange={e => setReviewOnly(e.target.checked)} />
      Yalnızca inceleme gerekenleri göster</label>}
    <ul className="stack scroll" aria-label="Hakediş satırları" style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '54dvh' }}>
      {(reviewOnly ? review : rows).map(row => <li key={row.externalId} className="rule">
        <div className="row spread">
          <strong style={{ overflowWrap: 'anywhere' }}><bdi>{row.externalId}</bdi></strong>
          <span>Hakediş · {fmtMoney(row.net)} / Hesaplanan net · {fmtMoney(row.calculatedNet)}</span>
        </div>
        <div className="row">
          <span>Brüt · {fmtMoney(row.gross)} / Kasa · {amount(row.localGross)}</span>
          <span>İade · {fmtMoney(row.refund)} / Kasa · {amount(row.localRefund)}</span>
          <span>Komisyon · {fmtMoney(row.commission)} / Tahmin · {amount(row.estimatedCommission)}</span>
          <span>Diğer kesinti · {fmtMoney(row.deductions)}</span>
        </div>
        {partial(row) && <span className="band warn">Kısmi iade</span>}
        {negative(row) && <span className="band warn">Negatif hakediş</span>}
        {!needsReview(row) && <span>Hesap tutarlı</span>}
        {row.rateMissing && <p style={{ color: 'var(--crit)' }}>Komisyon oranı eksik. Dönem ayarlarını kontrol edin.</p>}
        {row.issues.map(code => {
          if (code === 'CONFLICT' && row.rateMissing && row.receiptConflict === false) return null;
          const uncertain = code === 'CONFLICT' && row.rateMissing && row.receiptConflict === undefined;
          return <p key={code} style={{ color: 'var(--crit)' }}>
            {uncertain ? 'Aynı sipariş numarasına ait kayıtları da karşılaştırın.' : issues[code]}
          </p>;
        })}
      </li>)}
    </ul>
  </div>;
}
