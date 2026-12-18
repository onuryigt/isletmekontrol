import MailOutline from '@mui/icons-material/MailOutline';
import SmsOutlined from '@mui/icons-material/SmsOutlined';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { PlatformSupportMailSettings } from './PlatformSupportMailSettings';
import { Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const endpoint = '/platform/channels';
const labels = { mail: 'E-posta', sms: 'SMS' };
const providers: Record<string, string> = { resend: 'Resend', postmark: 'Postmark', brevo: 'Brevo', netgsm: 'Netgsm', none: 'Kapalı' };
const choices = { mail: ['resend', 'postmark', 'brevo', 'none'], sms: ['netgsm', 'none'] };
type Kind = keyof typeof labels;
type Channel = {
  revision: number; dailyLimit?: number; unreadable?: boolean; source: 'panel' | 'server'; driver: string; configured: boolean;
  from: string; replyTo: string; user: string; secretSet: boolean; notifications: boolean;
};
type Settings = Record<Kind, Channel>;
type Editor = { kind: Kind; original: Channel; test: boolean };

const validEmail = (value: string) => value.length <= 254 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value);

function problem(e: unknown, test: boolean) {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'Başka bir yönetici ayarları değiştirdi. Pencereyi kapatıp ayarları yenileyin.';
    if (e.status === 403) return 'Bu işlem için platform yöneticisi yetkisi gerekiyor.';
    if (e.status === 429) return 'İstek sınırına ulaşıldı. Bir süre sonra tekrar deneyin.';
    if (e.status === 400) return test ? 'Alıcıyı ve kayıtlı sağlayıcı ayarlarını kontrol edin.' : 'Gönderici bilgilerini ve erişim anahtarını kontrol edin.';
  }
  return test ? 'Gönderim doğrulanamadı. Tekrar göndermeden önce sağlayıcı kayıtlarına bakın.'
    : 'Kayıt doğrulanamadı. Tekrar denemeden önce ayarları yenileyin.';
}

export function PlatformChannelsPage() {
  const me = usePlatformMe();
  const admin = me.data?.isPlatformAdmin && me.data.role === 'ADMIN';
  const q = usePlatformQuery<Settings>(['channels'], endpoint, !!admin);
  const qc = useQueryClient();
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState('');
  if (me.isPending) return <Loading />;
  if (!admin) return <Alert severity="warning">Bu sayfa için yetkiniz yok.</Alert>;
  if (q.isPending) return <Loading />;
  const settings = q.data;
  if (q.isError || !settings || !['mail', 'sms'].every((k) => Number.isInteger(settings[k as Kind]?.revision))) {
    return <Alert severity="error" action={<Button onClick={() => void q.refetch()}>Tekrar dene</Button>}>İletişim ayarları alınamadı.</Alert>;
  }
  const launch = (kind: Kind, test: boolean) => {
    setNotice('');
    setEditor({ original: settings[kind], kind, test });
  };
  return <>
    <PageHeader title="İletişim kanalları" subtitle="Tüm müşteriler için gönderici hesaplarını ve doğrulama mesajlarını yönetin."
      action={<Button variant="outlined" disabled={q.isFetching} onClick={() => { setNotice(''); void q.refetch(); }}>Yenile</Button>} />
    {notice && <Alert sx={{ mb: 2 }} severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
      {(['mail', 'sms'] as const).map((kind) => {
        const channel = settings[kind];
        const enabled = !['none', 'memory', 'log'].includes(channel.driver);
        const mail = kind === 'mail';
        const ready = enabled && channel.configured && !channel.unreadable;
        const rows = [
          ['Sağlayıcı', providers[channel.driver] ?? 'Sunucu sağlayıcısı'],
          ['Gönderici', channel.from || '—'],
          ...(mail ? [['Yanıt adresi', channel.replyTo || 'Gönderici adresi'], ['Bildirim ve özetler', ready && channel.notifications ? 'Açık' : 'Kapalı']]
            : [['Kullanıcı kodu', channel.user || '—'], ['Günlük doğrulama sınırı', ready ? String(channel.dailyLimit ?? 500) : '—']]),
          ['Erişim bilgisi', channel.secretSet ? 'Kayıtlı' : channel.source === 'server' && ready ? 'Sunucuda' : 'Yok'],
          ['Kaynak', (channel.source === 'panel' ? 'Firma paneli' : 'Sunucu') + ' · Sürüm ' + channel.revision],
        ];
        return <Card key={kind} component="section" aria-label={labels[kind]} variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            {mail ? <MailOutline /> : <SmsOutlined />}
            <Typography component="h2" variant="h6" sx={{ flex: 1 }}>{labels[kind]}</Typography>
            <Chip size="small" color={ready ? 'success' : enabled ? 'warning' : 'default'} label={ready ? 'Yapılandırıldı' : enabled ? 'Eksik bilgi' : 'Kapalı'} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ my: 2 }}>
            {mail ? 'Hesap doğrulama ve parola yenileme iletileri ile isteğe bağlı bildirimler.' : 'Telefon doğrulama kodları için Netgsm hesabı ve onaylı mesaj başlığı.'}
          </Typography>
          {channel.unreadable && <Alert severity="error" sx={{ mt: 1.5 }}>Kayıtlı yapılandırma okunamadı. Sağlayıcı ve erişim bilgilerini yeniden girin.</Alert>}
          <Box component="dl" sx={{ my: 2 }}>
            {rows.map(([label, value]) => <Box key={label} sx={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 1, py: 1.1, borderTop: 1, borderColor: 'divider' }}>
              <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
              <Typography component="dd" variant="body2" fontWeight={600} sx={{ m: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>)}
          </Box>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button variant="contained" onClick={() => launch(kind, false)}>Düzenle</Button>
            <Button variant="outlined" disabled={!ready} onClick={() => launch(kind, true)}>Test gönder</Button>
          </Stack>
        </Card>;
      })}
    </Box>
    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
      Kayıtlı anahtarlar panelde gösterilmez. Değişiklikler 15 saniye içinde uygulanır. Teslimatı doğrulamak için sağlayıcı kayıtlarını kontrol edin.
    </Typography>
    <PlatformSupportMailSettings />
    {editor && <ChannelDialog editor={editor} stale={settings[editor.kind].revision !== editor.original.revision}
      close={() => setEditor(undefined)} done={(channel) => {
        void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
        if (channel) qc.setQueryData<Settings>(['platform', 'channels'], (old) =>
          old && old[editor.kind].revision <= channel.revision ? { ...old, [editor.kind]: channel } : old);
        setNotice(labels[editor.kind] + (channel ? ' ayarları kaydedildi.' : ' için test isteği sağlayıcıya gönderildi.'));
        setEditor(undefined);
      }} />}
  </>;
}

function ChannelDialog({ editor, stale, close, done }: {
  editor: Editor; stale: boolean; close(): void; done(saved?: Channel): void;
}) {
  const { original, kind, test } = editor;
  const mail = kind === 'mail';
  const platform = usePlatform();
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const [driver, setDriver] = useState(original.unreadable ? 'none' : original.driver);
  const [from, setFrom] = useState(original.from);
  const [replyTo, setReplyTo] = useState(original.replyTo);
  const [user, setUser] = useState(original.user);
  const [limit, setLimit] = useState(String(original.dailyLimit ?? 500));
  const [secret, setSecret] = useState('');
  const [notifications, setNotifications] = useState(original.notifications);
  const [reason, setReason] = useState('');
  const [recipient, setRecipient] = useState('');
  const to = mail ? recipient.trim() : recipient.replace(/[ +()-]/g, '').replace(/^0?5/, '905');
  const enabled = driver !== 'none';
  const needSecret = enabled && (original.unreadable || driver !== original.driver || !original.secretSet || (!mail && user.trim() !== original.user));
  const validSender = mail ? validEmail(from.trim()) && (!replyTo.trim() || validEmail(replyTo.trim()))
    : /^[A-Za-z0-9 ]{3,11}$/.test(from.trim()) && /^[A-Za-z0-9._-]{3,60}$/.test(user.trim())
      && /^\d{1,6}$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 100000;
  const leaked = !!secret.trim() && reason.includes(secret.trim());
  const valid = test ? mail ? validEmail(to) : /^905\d{9}$/.test(to)
    : !leaked && choices[kind].includes(driver) && reason.trim().length >= 8 && reason.trim().length <= 200 &&
      (!enabled || (validSender && (!needSecret || !!secret.trim())));
  const save = async () => {
    if (busy.current || !valid || stale || !review) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      if (test) {
        const result = await platform.post<{ ok: boolean }>(endpoint + '/' + kind + '/test', { to });
        if (!result.ok) throw new Error();
        done();
      } else {
        const saved = await platform.put<Channel>(endpoint + '/' + kind, {
          revision: original.revision, driver, from: enabled ? from.trim() : '', replyTo: enabled && mail ? replyTo.trim() : '',
          user: enabled && !mail ? user.trim() : '', notifications: enabled && mail && notifications, reason: reason.trim(),
          ...(enabled && !mail ? { dailyLimit: Number(limit) } : {}),
          ...(enabled && secret.trim() ? { secret } : {}),
        });
        if (!Number.isInteger(saved?.revision) || saved.revision <= original.revision) throw new Error();
        done(saved);
      }
    } catch (e) {
      setError(problem(e, test));
      setReview(false);
      setSecret('');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return <Dialog open onClose={() => { if (!busy.current) close(); }} fullWidth maxWidth="sm" aria-labelledby="channel-title">
    <DialogTitle id="channel-title">{labels[kind]} · {review ? 'Onay' : test ? 'Test gönderimi' : 'Gönderici ayarları'}</DialogTitle>
    <DialogContent>
      <Stack gap={2} sx={{ mt: 1 }}>
        {stale && <Alert severity="warning">Ayarlar değişti. Pencereyi kapatıp güncel ayarları kontrol edin.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {test ? <>
          <Alert severity="warning">Kayıtlı sağlayıcı üzerinden gerçek bir ileti gönderilir. Sağlayıcınız ücret alabilir.</Alert>
          {review ? <Typography sx={{ overflowWrap: 'anywhere' }}>Alıcı · {to}</Typography> :
            <TextField label={mail ? 'Alıcı e-postası' : 'Alıcı telefonu'} value={recipient} onChange={(e) => setRecipient(e.target.value)}
              helperText={mail ? 'Erişebildiğiniz bir adres girin.' : 'Örnek biçim 905xxxxxxxxx'} type={mail ? 'email' : 'tel'} />}
        </> : review ? <>
          <Alert severity="warning">Bu değişiklik tüm müşterileri etkiler.</Alert>
          <Typography>Sağlayıcı · {providers[original.driver] ?? original.driver} → {providers[driver]}</Typography>
          {enabled && <>
            <Typography sx={{ overflowWrap: 'anywhere' }}>Gönderici · {from.trim()}</Typography>
            <Typography sx={{ overflowWrap: 'anywhere' }}>{mail ? 'Yanıt adresi · ' + (replyTo.trim() || from.trim()) : 'Kullanıcı kodu · ' + user.trim()}</Typography>
            {!mail && <Typography>Günlük doğrulama sınırı · {Number(limit)}</Typography>}
            {mail && <Typography>Bildirim ve özetler · {notifications ? 'Açık' : 'Kapalı'}</Typography>}
            <Typography>{secret.trim() ? 'Yeni erişim bilgisi kaydedilecek.' : 'Kayıtlı erişim bilgisi korunacak.'}</Typography>
          </>}
          <Typography sx={{ overflowWrap: 'anywhere' }}>İşlem nedeni · {reason.trim()}</Typography>
        </> : <>
          <TextField select label="Sağlayıcı" SelectProps={{ native: true }} value={driver}
            onChange={(e) => { setDriver(e.target.value); setSecret(''); }}>
            {!choices[kind].includes(driver) && <option disabled value={driver}>Sunucu sağlayıcısı</option>}
            {choices[kind].map((key) => <option key={key} value={key}>{providers[key]}</option>)}
          </TextField>
          {enabled && <>
            <TextField label={mail ? 'Gönderici e-postası' : 'Gönderici başlığı'} value={from} onChange={(e) => setFrom(e.target.value)}
              helperText={mail ? 'Doğrulanmış adresi görünen ad olmadan girin.' : '3–11 karakter, yalnızca A–Z, a–z, rakam ve boşluk.'} />
            {mail ? <TextField label="Yanıt adresi" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} helperText="İsteğe bağlı" />
              : <TextField label="Netgsm kullanıcı kodu" helperText="3–60 karakter. Kodu değiştirirseniz parolayı yeniden girin." value={user} onChange={(e) => setUser(e.target.value)} />}
            {!mail && <TextField label="Günlük doğrulama sınırı" value={limit} onChange={(e) => setLimit(e.target.value)}
              inputProps={{ inputMode: 'numeric', maxLength: 6 }} helperText="Tüm müşteriler için günde 1 ile 100.000 arasında kod." />}
            <TextField label={mail ? 'API anahtarı' : 'Netgsm API parolası'} type="password" autoComplete="new-password" value={secret}
              inputProps={{ maxLength: 512 }} onChange={(e) => setSecret(e.target.value)} helperText={needSecret ? 'Bu sağlayıcı için gerekli.' : 'Boş bırakırsanız mevcut bilgi korunur.'} />
            {mail && <FormControlLabel control={<Switch checked={notifications} onChange={(e) => setNotifications(e.target.checked)} />}
              label="Bildirim ve özetleri de e-postayla gönder" />}
          </>}
          <TextField multiline minRows={2} label="Değişiklik nedeni" value={reason} inputProps={{ maxLength: 200 }}
            onChange={(e) => setReason(e.target.value)} error={leaked}
            helperText={leaked ? 'Erişim bilgisini nedenden kaldırın.' : '8–200 karakter. İşlem kaydına girer, parola veya anahtar yazmayın.'} />
        </>}
        {!test && original.source === 'server' && <Alert severity="info">Kaydettiğinizde bu kanal için sunucudaki varsayılan ayarın yerini panel ayarı alır.</Alert>}
        {!test && !enabled && original.secretSet && <Typography>Kanal kapatılınca paneldeki erişim bilgisi silinir. Yeniden açarken tekrar girmeniz gerekir.</Typography>}
        {!test && !enabled && <Alert severity="error">{mail ? 'E-posta doğrulama ve parola yenileme iletileri duracak.' : 'Telefon doğrulaması kapatılacak.'}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={saving}>Vazgeç</Button>
      {review && <Button disabled={saving} onClick={() => setReview(false)}>Geri</Button>}
      {review ? <Button variant="contained" disabled={!valid || saving || stale} onClick={() => void save()}>
        {test ? 'Onayla ve gönder' : 'Onayla ve kaydet'}</Button> :
        <Button variant="contained" disabled={!valid || stale} onClick={() => setReview(true)}>Gözden geçir</Button>}
    </DialogActions>
  </Dialog>;
}
