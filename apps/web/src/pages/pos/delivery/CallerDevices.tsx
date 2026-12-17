import { useEffect, useState } from 'react';
import { API_BASE } from '../../../config';
import { errorText } from '../../../components/common';
import { useRead } from './shared';
import type { Client } from './types';

type Device = { id: string; name: string | null; pairedAt: string | null; lastSeenAt: string | null; expiresAt: string | null };
type Invite = { id: string; code: string; expiresAt: string };
const date = (value: string) => new Date(value).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

export function CallerDevices({ api, enabled }: { api: Client; enabled: boolean }) {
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

  return <section className="card stack" aria-label="Android arayan numara">
    <h2>Android arayan numara</h2>
    <p className="hint">{enabled
      ? 'İşletme telefonunu bu şubeye bağlayın. Gelen cep telefonu numaraları kasada görünür. Sipariş otomatik açılmaz.'
      : 'Yeni cihaz bağlamak için telefon siparişini açıp şube kurallarını kaydedin.'}</p>
    {(error || failure) && <p role="alert">{failure || error}</p>}
    {enabled && <button type="button" disabled={busy} onClick={() => change()}>
      {invite || data?.some(d => !d.pairedAt) ? 'Yeni kod üret ve eskisini iptal et' : 'Eşleştirme kodu oluştur'}
    </button>}
    {invite && enabled && <div role="status" className="stack">
      <p>Android uygulamasına sunucu adresini ve tek kullanımlık kodu girin.</p>
      <code>{server}</code>
      <strong style={{ fontSize: 24, letterSpacing: 3 }}>{invite.code}</strong>
      <small>Son kullanım {date(invite.expiresAt)}. Bu kodu paylaşmayın.</small>
    </div>}
    {data?.map(d => <div className="row spread rule" key={d.id}>
      <div><strong>{d.name || 'Eşleştirme bekleniyor'}</strong>
        <div className="hint">{d.pairedAt ? d.lastSeenAt ? 'Son çağrı ' + date(d.lastSeenAt) : 'Bağlandı · ' + date(d.pairedAt)
          : d.expiresAt && 'Son kullanım ' + date(d.expiresAt)}</div>
      </div>
      {confirm === d.id ? <div className="row">
        <button type="button" disabled={busy} onClick={() => change(d.id)}>Kaldırmayı onayla</button>
        <button type="button" disabled={busy} onClick={() => setConfirm('')}>Vazgeç</button>
      </div> : <button type="button" disabled={busy} onClick={() => setConfirm(d.id)}>{d.pairedAt ? 'Bağlantıyı kaldır' : 'Kodu iptal et'}</button>}
    </div>)}
  </section>;
}
