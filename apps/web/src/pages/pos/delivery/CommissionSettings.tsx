import { fmtPct } from '../../../lib/format';
import { t } from '../../../i18n';
import { useRef, useState } from 'react';
import type { Platform } from './types';
import type { SettingsProps } from './Settings';

function percent(bp: number | null) {
  return bp === null ? t('Oran girilmedi') : fmtPct(bp / 100, 2);
}

export function CommissionSettings({ platform, commission, save }: {
  platform: string; commission: NonNullable<Platform['commission']>; save: SettingsProps['save'];
}) {
  const [missing, setMissing] = useState(false);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return <form className="stack" onSubmit={async event => {
    event.preventDefault();
    if (saving.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = String(data.get('rate') ?? '').trim();
    const bp = Math.round(Number(value.replace(',', '.')) * 100);
    if (!missing && (!/^\d{1,3}([,.]\d{1,2})?$/.test(value) || bp > 10000)) {
      setError(t('0 ile 100 arasında, virgülden sonra en fazla iki basamaklı bir oran girin.'));
      return;
    }
    const from = data.get('from');
    setError('');
    saving.current = true;
    setPending(true);
    try {
      const saved = await save('/commission', { platform, rateBp: missing ? null : bp, ...(from ? { from } : {}) });
      if (saved) {
        form.reset();
        setMissing(false);
      }
    } finally {
      saving.current = false;
      setPending(false);
    }
  }}>
    <strong>{t('Bugünkü komisyon')} · {percent(commission.rateBp)}</strong>
    <label>{t('Yeni komisyon (%)')}<input name="rate" inputMode="decimal" placeholder={t('Örn. 12,75')} disabled={missing || pending} required={!missing} onChange={() => setError('')} /></label>
    <label><input type="checkbox" checked={missing} disabled={pending} onChange={e => { setMissing(e.target.checked); setError(''); }} />{t('Oranı bilinmiyor olarak işaretle')}</label>
    <small>{t('Komisyon alınmıyorsa 0 girin. Oran bilinmiyorsa net ciro ve kâr hesaplanmaz.')}</small>
    <label>{t('Başlangıç tarihi')}<input type="date" name="from" min="2000-01-02" disabled={pending} /></label>
    <small>{t('Boş bırakırsanız şubenin bugünkü tarihi kullanılır. Yeni oran bir sonraki değişikliğe kadar eksik sipariş oranlarını tamamlar. Kayıtlı sipariş oranları korunur.')}</small>
    {error && <p role="alert">{error}</p>}
    <button className="go" disabled={pending}>{t('Komisyonu kaydet')}</button>
    {commission.history.length > 0 && <details><summary>{t('Komisyon geçmişi ve planlanan oranlar')}</summary>
      {commission.history.map(r => <p key={r.from ?? 'base'}>{r.from ? r.from.split('-').reverse().join('.') : t('Önceki dönem')} · {percent(r.rateBp)} · {r.byName}</p>)}
    </details>}
  </form>;
}
