import { useEffect, useState } from 'react';
import { API_BASE } from '../../../config';
import { errorText } from '../../../components/common';
import { MissedCalls } from './MissedCalls';
import { useRead } from './shared';
import type { Client } from './types';
import { dateFormat, t } from '../../../i18n';

type Device = { id: string; name: string | null; pairedAt: string | null; lastSeenAt: string | null; expiresAt: string | null };
type Invite = { id: string; code: string; expiresAt: string };
const date = (value: string) => dateFormat({ dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));

export function CallerDevices({ api, enabled, missed }: { api: Client; enabled: boolean; /** Sunucu kaçan arama dökümünü biliyor. */ missed?: boolean }) {
  const [invite, setInvite] = useState<Invite>();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const { data, refresh, error } = useRead<Device[]>(api, '/caller', invite ? 5000 : 0);
  const server = new URL(API_BASE, window.location.origin).origin;
  useEffect(() => {
    if (!invite) return;
    if (!enabled || data?.some(d => d.id === invite.id && d.pairedAt)) { setInvite(undefined); return; }
    const timer = setTimeout(() => setInvite(undefined), Math.max(0, Date.parse(invite.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [data, enabled, invite]);

  async function change(id?: string) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      if (id) {
        await api.post('/caller/' + id + '/revoke', {});
        if (id === invite?.id) setInvite(undefined);
      } else {
        setInvite(await api.post<Invite>('/caller/code', {}));
      }
      setConfirm('');
      await refresh();
    } catch (e) { setFailure(errorText(e)); }
    finally { setBusy(false); }
  }

  return <section className="card stack" aria-label={t('Android arayan numara')}>
    <h2>{t('Android arayan numara')}</h2>
    <p className="hint">{enabled
      ? t('İşletme telefonunu bu şubeye bağlayın. Gelen cep telefonu numaraları kasada görünür. Sipariş otomatik açılmaz.')
      : t('Yeni cihaz bağlamak için telefon siparişini açıp şube kurallarını kaydedin.')}</p>
    {(error || failure) && <p role="alert">{failure || error}</p>}
    {enabled && <button type="button" disabled={busy} onClick={() => change()}>
      {invite || data?.some(d => !d.pairedAt) ? t('Yeni kod üret ve eskisini iptal et') : t('Eşleştirme kodu oluştur')}
    </button>}
    {invite && enabled && <div role="status" className="stack">
      <p>{t('Android uygulamasına sunucu adresini ve tek kullanımlık kodu girin.')}</p>
      <code>{server}</code>
      <strong style={{ fontSize: 24, letterSpacing: 3 }}>{invite.code}</strong>
      <small>{t('Son kullanım {tarih}. Bu kodu paylaşmayın.', { tarih: date(invite.expiresAt) })}</small>
    </div>}
    {data?.map(d => <div className="row spread rule" key={d.id}>
      <div><strong>{d.name || t('Eşleştirme bekleniyor')}</strong>
        <div className="hint">{d.pairedAt ? d.lastSeenAt ? t('Son çağrı') + ' ' + date(d.lastSeenAt) : t('Bağlandı') + ' · ' + date(d.pairedAt)
          : d.expiresAt && t('Son kullanım') + ' ' + date(d.expiresAt)}</div>
      </div>
      {confirm === d.id ? <div className="row">
        <button type="button" disabled={busy} onClick={() => change(d.id)}>{t('Kaldırmayı onayla')}</button>
        <button type="button" disabled={busy} onClick={() => setConfirm('')}>{t('Vazgeç')}</button>
      </div> : <button type="button" disabled={busy} onClick={() => setConfirm(d.id)}>{d.pairedAt ? t('Bağlantıyı kaldır') : t('Kodu iptal et')}</button>}
    </div>)}
    {missed && enabled && data?.some(d => d.pairedAt) && <MissedCalls api={api} />}
  </section>;
}
