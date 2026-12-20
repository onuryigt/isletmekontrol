import MailOutline from '@mui/icons-material/MailOutline';
import SmsOutlined from '@mui/icons-material/SmsOutlined';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, Switch, TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { ChannelProfiles } from './ChannelProfiles';
import { PlatformSupportMailSettings } from './PlatformSupportMailSettings';
import { Loading, PageHeader } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const endpoint = '/platform/channels';
const labels = { mail: 'E-posta', sms: 'SMS' };
const providers: Record<string, string> = { resend: 'Resend', postmark: 'Postmark', brevo: 'Brevo', netgsm: 'Netgsm', smtp: 'SMTP', http_sms: 'Özel HTTPS API', none: 'Kapalı' };
const choices = { mail: ['resend', 'postmark', 'brevo', 'smtp', 'none'], sms: ['netgsm', 'http_sms', 'none'] };
type Kind = keyof typeof labels;
const authLabels = { bearer: 'Bearer', basic: 'Basic', 'api-key': 'X-API-Key' };
const formats = { '90': '905xxxxxxxxx', '+': '+905xxxxxxxxx', local: '5xxxxxxxxx' };
const fieldLabels = { toField: 'Alıcı alanı', textField: 'Mesaj alanı', fromField: 'Başlık alanı', successField: 'Yanıttaki durum alanı' };
type Field = keyof typeof fieldLabels;
type Channel = {
  smtpHost?: string; smtpPort?: number;
  endpoint?: string; auth?: keyof typeof authLabels; numberFormat?: keyof typeof formats;
  toField?: string; textField?: string; fromField?: string; successField?: string; successValue?: string;
  revision: number; dailyLimit?: number; unreadable?: boolean; source: 'panel' | 'server'; driver: string; configured: boolean;
  from: string; replyTo: string; user: string; secretSet: boolean; notifications: boolean;
};
type PhoneVerification = { enabled: boolean; available: boolean; active: boolean };
type Settings = Record<Kind, Channel> & { phoneVerification?: PhoneVerification };
type Editor = { kind: Kind; original: Channel; test: boolean };

const validEmail = (value: string) => value.length <= 254 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value);

function validHost(host: string) {
  return host.length <= 253 && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    && /\.[a-z]{2,}$/i.test(host) && !/\.(?:local|localhost|internal|lan|home|invalid|onion|arpa)$/i.test(host);
}
function validEndpoint(url: string) {
  const parts = /^https:\/\/([A-Za-z0-9.-]+)(?::443)?(\/[A-Za-z0-9/_~.-]*)?$/.exec(url);
  return !!parts && url.length <= 512 && validHost(parts[1]) && !/\/{2}|(?:^|\/)\.{1,2}(?:\/|$)/.test(parts[2] ?? '');
}
const security = (port: number) => port === 465 ? 'TLS' : 'STARTTLS';
const isField = (name: string) => /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(name)
  && !Object.hasOwn(Object.prototype, name);

function details(channel: Channel): string[][] {
  if (channel.driver === 'smtp') return [
    ['Posta sunucusu', channel.smtpHost || '—'],
    ['Bağlantı', channel.smtpPort ? channel.smtpPort + ' · ' + security(channel.smtpPort) : '—'],
    ['SMTP kullanıcı adı', channel.user || '—'],
  ];
  if (channel.driver === 'http_sms') return [
    ['HTTPS adresi', channel.endpoint || '—'],
    ['Kimlik doğrulama', authLabels[channel.auth ?? 'bearer']],
    ...(channel.auth === 'basic' ? [['Kullanıcı', channel.user]] : []),
    ['Numara biçimi', formats[channel.numberFormat ?? '90']],
    ['Yanıt koşulu', (channel.successField ?? 'ok') + ' = ' + (channel.successValue ?? 'true')],
  ];
  return [];
}

function problem(e: unknown, test: boolean) {
  if (e instanceof ApiError) {
    if (e.status === 409) return 'Başka bir yönetici ayarları değiştirdi. Pencereyi kapatıp ayarları yenileyin.';
    if (e.status === 403) return 'Bu işlem için platform yöneticisi yetkisi gerekiyor.';
    if (e.status === 502 && test && e.code?.startsWith('CHANNEL_TEST_')) return e.message;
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
          ['Gönderici', channel.from || '—'], ...details(channel),
          ...(mail ? [['Yanıt adresi', channel.replyTo || 'Gönderici adresi'], ['Bildirim ve özetler', ready && channel.notifications ? 'Açık' : 'Kapalı']]
            : [...(channel.driver === 'http_sms' ? [] : [['Kullanıcı kodu', channel.user || '—']]), ['Günlük doğrulama sınırı', ready ? String(channel.dailyLimit ?? 500) : '—']]),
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
            {mail ? 'Hesap doğrulama ve parola yenileme iletileri ile isteğe bağlı bildirimler.' : 'Telefon doğrulama kodlarını Netgsm veya kendi HTTPS sağlayıcınız üzerinden gönderin.'}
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
          <ChannelProfiles kind={kind} revision={channel.revision} configured={channel.configured && channel.source==='panel'} />
        </Card>;
      })}
    </Box>
    <PhoneVerificationCard state={settings.phoneVerification} saved={(next) => {
      qc.setQueryData<Settings>(['platform', 'channels'], (old) => old && { ...old, phoneVerification: next });
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
    }} />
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

/** "Kayıtta telefon numarasını SMS ile doğrula" anahtarı; kapalıyken doğrulamalar e-postayla yapılır. */
function PhoneVerificationCard({ state, saved }: { state?: PhoneVerification; saved(next: PhoneVerification): void }) {
  const platform = usePlatform();
  const [target, setTarget] = useState<boolean>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!state) return null;
  const blocked = !state.enabled && !state.available;
  const submit = async () => {
    if (target === undefined) return;
    setBusy(true);
    setError('');
    try {
      saved(await platform.put<PhoneVerification>(endpoint + '/sms/verification', { enabled: target, reason: reason.trim() }));
      setTarget(undefined);
      setReason('');
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? e.message : 'Ayar kaydedilemedi. Sayfayı yenileyip tekrar deneyin.');
    } finally { setBusy(false); }
  };
  return <Card component="section" aria-label="Kayıtta telefon doğrulaması" variant="outlined" sx={{ p: 2.5, mt: 2, minWidth: 0 }}>
    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
      <Typography component="h2" variant="h6" sx={{ flex: 1, minWidth: 0 }}>Kayıtta telefon doğrulaması</Typography>
      <Chip size="small" color={state.active ? 'success' : 'default'} label={state.active ? 'Açık' : 'Kapalı'} />
    </Stack>
    <Typography variant="body2" color="text.secondary" sx={{ my: 2 }}>
      Kapalıyken kayıt ve hesap doğrulaması yalnız e-posta koduyla tamamlanır; telefon numarası doğrulanmamış olarak kaydedilir.
      SMS bildirimleri bu ayardan etkilenmez.
    </Typography>
    <FormControlLabel control={<Switch checked={target ?? state.enabled} disabled={busy || blocked}
      onChange={(e) => { setError(''); setTarget(e.target.checked === state.enabled ? undefined : e.target.checked); }} />}
      label="Kayıtta telefon numarasını SMS ile doğrula" />
    {blocked && <Alert severity="info" sx={{ mt: 1 }}>SMS sağlayıcısı kapalıyken bu ayar açılamaz. Önce SMS kartından sağlayıcıyı kurun.</Alert>}
    {state.enabled && !state.available && <Alert severity="warning" sx={{ mt: 1 }}>SMS sağlayıcısı kapalı olduğu için doğrulama şu an uygulanmıyor.</Alert>}
    {target !== undefined && <Stack spacing={1.5} sx={{ mt: 2 }}>
      <TextField multiline minRows={2} label="Değişiklik nedeni" value={reason} inputProps={{ maxLength: 200 }}
        helperText="En az 8 karakter. İşlem kaydına yazılır." onChange={(e) => setReason(e.target.value)} />
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button variant="contained" disabled={busy || reason.trim().length < 8} onClick={() => void submit()}>Kaydet</Button>
        <Button disabled={busy} onClick={() => { setTarget(undefined); setReason(''); setError(''); }}>Vazgeç</Button>
      </Stack>
    </Stack>}
  </Card>;
}

function ChannelDialog({ editor, stale, close, done }: {
  editor: Editor; stale: boolean; close(): void; done(saved?: Channel): void;
}) {
  const { original, kind, test } = editor;
  const mail = kind === 'mail';
  const platform = usePlatform();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [draftTest, setDraftTest] = useState(false);
  const [draftSent, setDraftSent] = useState(false);
  const sending = test || draftTest;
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
  const [smtpHost, setSmtpHost] = useState(original.smtpHost ?? '');
  const [smtpPort, setSmtpPort] = useState(original.smtpPort ?? 587);
  const [url, setUrl] = useState(original.endpoint ?? '');
  const [auth, setAuth] = useState(original.auth ?? 'bearer');
  const [numberFormat, setFormat] = useState(original.numberFormat ?? '90');
  const [fields, setFields] = useState<Record<Field, string>>({
    toField: original.toField ?? 'to', textField: original.textField ?? 'text',
    fromField: original.fromField ?? 'from', successField: original.successField ?? 'ok',
  });
  const [successValue, setSuccessValue] = useState(original.successValue ?? 'true');
  const to = mail ? recipient.trim() : recipient.replace(/[ +()-]/g, '').replace(/^0?5/, '905');
  const enabled = driver !== 'none';
  const smtp = driver === 'smtp';
  const http = driver === 'http_sms';
  const needsUser = smtp || (http && auth === 'basic') || driver === 'netgsm';
  const account = needsUser ? user.trim() : '';
  const needSecret = enabled && (original.unreadable || driver !== original.driver || !original.secretSet ||
    account !== original.user || ((smtp || http) && from.trim() !== original.from) ||
    (smtp && (smtpHost.trim() !== original.smtpHost || smtpPort !== original.smtpPort)) ||
    (http && (url.trim() !== original.endpoint || auth !== original.auth)));
  const validAccount = !needsUser || (driver === 'netgsm' ? /^[A-Za-z0-9._-]{3,60}$/.test(account)
    : /^[a-zA-Z0-9@._+-]+$/.test(account) && account.length <= (smtp ? 254 : 120));
  const senderOK = mail ? validEmail(from.trim()) && (!replyTo.trim() || validEmail(replyTo.trim()))
    : /^[A-Za-z0-9 ]{3,11}$/.test(from.trim()) && /^\d{1,6}$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 100000;
  const fieldsOK = Object.values(fields).every(isField) && new Set([fields.toField, fields.fromField, fields.textField]).size === 3;
  const responseOK = successValue.trim().length > 0 && successValue.length <= 80 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(successValue);
  const validSender = senderOK && validAccount && (!smtp || (validHost(smtpHost.trim()) && [465, 587, 2525].includes(smtpPort))) &&
    (!http || (validEndpoint(url.trim()) && fieldsOK && responseOK));
  const secretOK = secret ? secret.trim() === secret && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(secret)
    && (!((mail && !smtp) || (http && auth !== 'basic')) || /^[!-~]+$/.test(secret)) : !needSecret;
  const leaked = !!secret.trim() && reason.includes(secret.trim());
  const extra = smtp ? { smtpHost: smtpHost.trim(), smtpPort } :
    http ? { endpoint: url.trim(), auth, numberFormat, ...fields, successValue: successValue.trim() } : {};
  const readyDraft = enabled && !leaked && choices[kind].includes(driver) && validSender && secretOK;
  const valid = sending ? (test || readyDraft) && (mail ? validEmail(to) : /^905\d{9}$/.test(to))
    : !leaked && reason.trim().length >= 8 && reason.trim().length <= 200 && (!enabled || readyDraft);
  // Birincil düğme neden pasif: kısa açıklama düğmenin yanında görünür.
  const recipientOK = mail ? validEmail(to) : /^905\d{9}$/.test(to);
  const hint = stale ? 'Ayarlar değişti; pencereyi kapatıp yenileyin.'
    : leaked ? 'Parola veya anahtarı değişiklik nedeninden kaldırın.'
    : sending ? (!test && !readyDraft ? 'Önce eksik ya da hatalı alanları düzeltin.' : !recipientOK ? (mail ? 'Geçerli bir alıcı e-postası yazın.' : 'Alıcı telefonunu 905xxxxxxxxx biçiminde yazın.') : '')
    : enabled && !choices[kind].includes(driver) ? 'Bir sağlayıcı seçin.'
    : enabled && !validSender ? 'Gönderici ve bağlantı bilgilerini kontrol edin.'
    : enabled && !secretOK ? (secret ? 'Parola veya anahtarı kontrol edin.' : 'Bu sağlayıcı için parola veya anahtar girin.')
    : reason.trim().length < 8 ? 'Kaydetmek için değişiklik nedenini yazın (en az 8 karakter).' : '';
  const draftHint = !enabled ? '' : !readyDraft ? 'Deneme için önce eksik alanları doldurun.' : '';
  const payload = {
    revision: original.revision, driver, from: enabled ? from.trim() : '', replyTo: enabled && mail ? replyTo.trim() : '',
    ...extra, user: account, notifications: enabled && mail && notifications, reason: draftTest ? 'Taslak testi' : reason.trim(),
    ...(enabled && !mail ? { dailyLimit: Number(limit) } : {}),
    ...(enabled && secret.trim() ? { secret } : {}),
  };
  const target = draftTest ? { ...original, driver, from: from.trim(), user: account, ...extra } : original;
  const save = async () => {
    if (busy.current || !valid || stale || !review) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      if (sending) {
        const result = await platform.post<{ ok: boolean }>(endpoint + '/' + kind + '/test', {
          to, revision: original.revision, ...(draftTest ? { draft: payload } : {}),
        });
        if (!result.ok) throw new Error();
        if (draftTest) {
          setDraftSent(true);
          setDraftTest(false);
          setReview(false);
          setRecipient('');
        } else done();
      } else {
        const saved = await platform.put<Channel>(endpoint + '/' + kind, payload);
        if (!Number.isInteger(saved?.revision) || saved.revision <= original.revision) throw new Error();
        done(saved);
      }
    } catch (e) {
      setDraftTest(false);
      setError(problem(e, sending));
      setReview(false);
      setSecret('');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const shownHint = review ? '' : hint || (sending ? '' : draftHint);
  const primaryLabel = review ? (sending ? 'Onayla ve gönder' : 'Onayla ve kaydet') : sending ? 'Gönder' : 'Kaydet';
  return <Dialog open onClose={() => { if (!busy.current) close(); }} fullWidth fullScreen={narrow} maxWidth="sm" aria-labelledby="channel-title">
    <DialogTitle id="channel-title">{labels[kind]} · {review ? 'Onay' : draftTest ? 'Deneme gönderimi' : test ? 'Test gönderimi' : 'Gönderici ayarları'}</DialogTitle>
    <DialogContent onChangeCapture={() => setDraftSent(false)}>
      <Stack gap={2} sx={{ mt: 1 }}>
        {stale && <Alert severity="warning">Ayarlar değişti. Pencereyi kapatıp güncel ayarları kontrol edin.</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {draftSent && <Alert severity="success">Taslak testi sağlayıcıya iletildi. Ayarlar henüz kaydedilmedi. Teslimatı alıcıdan kontrol edin.</Alert>}
        {sending ? <>
          <Alert severity="warning">{draftTest ? 'Taslak ayarlarıyla gerçek bir ileti gönderilir. Mevcut ayarlar korunur.' : 'Kayıtlı sağlayıcı üzerinden gerçek bir ileti gönderilir.'} Sağlayıcınız ücret alabilir.</Alert>
          <Typography sx={{ overflowWrap: 'anywhere' }}>{providers[target.driver] ?? 'Sunucu sağlayıcısı'} · {target.from || 'Kayıtlı gönderici'} · {draftTest ? 'Taslak' : 'Sürüm ' + original.revision}</Typography>
          {details(target).slice(0, 2).map(([name, text]) => <Typography key={name} sx={{ overflowWrap: 'anywhere' }}>{name} · {text}</Typography>)}
          {review ? <Typography sx={{ overflowWrap: 'anywhere' }}>Alıcı · {to}</Typography> :
            <TextField label={mail ? 'Alıcı e-postası' : 'Alıcı telefonu'} value={recipient} onChange={(e) => setRecipient(e.target.value)}
              helperText={mail ? 'Erişebildiğiniz bir adres girin.' : 'Örnek biçim 905xxxxxxxxx'} type={mail ? 'email' : 'tel'} />}
        </> : review ? <>
          <Alert severity="warning">Bu değişiklik tüm müşterileri etkiler.</Alert>
          <Typography>Sağlayıcı · {providers[original.driver] ?? original.driver} → {providers[driver]}</Typography>
          {enabled && <>
            <Typography sx={{ overflowWrap: 'anywhere' }}>Gönderici · {from.trim()}</Typography>
            {details({ ...original, driver, user: account, ...extra }).map(([name, text]) =>
              <Typography key={name} sx={{ overflowWrap: 'anywhere' }}>{name} · {text}</Typography>)}
            {http && <Typography sx={{ overflowWrap: 'anywhere' }}>Alıcı, mesaj ve başlık · {fields.toField}, {fields.textField}, {fields.fromField}</Typography>}
            {!http && <Typography sx={{ overflowWrap: 'anywhere' }}>{mail ? 'Yanıt adresi · ' + (replyTo.trim() || from.trim()) : 'Kullanıcı kodu · ' + user.trim()}</Typography>}
            {!mail && <Typography>Günlük doğrulama sınırı · {Number(limit)}</Typography>}
            {mail && <Typography>Bildirim ve özetler · {notifications ? 'Açık' : 'Kapalı'}</Typography>}
            <Typography>{secret.trim() ? 'Yeni erişim bilgisi kaydedilecek.' : 'Kayıtlı erişim bilgisi korunacak.'}</Typography>
          </>}
          <Typography sx={{ overflowWrap: 'anywhere' }}>İşlem nedeni · {reason.trim()}</Typography>
        </> : <>
          <TextField select label="Sağlayıcı" SelectProps={{ native: true }} value={driver}
            onChange={(e) => { setDriver(e.target.value); setSecret(''); setUser(e.target.value === original.driver ? original.user : ''); }}>
            {!choices[kind].includes(driver) && <option disabled value={driver}>Sunucu sağlayıcısı</option>}
            {choices[kind].map((key) => <option key={key} value={key}>{providers[key]}</option>)}
          </TextField>
          {enabled && <>
            <TextField label={mail ? 'Gönderici e-postası' : 'Gönderici başlığı'} value={from} onChange={(e) => { setFrom(e.target.value); if (smtp || http) setSecret(''); }}
              helperText={mail ? 'Doğrulanmış adresi görünen ad olmadan girin.' : '3–11 karakter, yalnızca A–Z, a–z, rakam ve boşluk.'} />
            {mail ? <TextField label="Yanıt adresi" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} helperText="İsteğe bağlı" />
              : !http && <TextField label="Netgsm kullanıcı kodu" helperText="3–60 karakter. Kodu değiştirirseniz parolayı yeniden girin." value={user} onChange={(e) => setUser(e.target.value)} />}
            {smtp && <>
              <TextField label="SMTP sunucusu" value={smtpHost} inputProps={{ maxLength: 253, autoCapitalize: 'none' }}
                error={!!smtpHost && !validHost(smtpHost.trim())} helperText="Genel alan adı girin. Örnek smtp.firma.com"
                onChange={e => { setSmtpHost(e.target.value); setSecret(''); }} />
              <TextField select label="Bağlantı noktası ve güvenlik" SelectProps={{ native: true }} value={smtpPort}
                onChange={e => { setSmtpPort(Number(e.target.value)); setSecret(''); }}
                helperText="Şifreli bağlantı zorunludur.">
                {[587, 465, 2525].map(port => <option key={port} value={port}>{port} · {security(port)}</option>)}
              </TextField>
            </>}
            {http && <>
              <Alert severity="info">Sağlayıcınız HTTPS üzerinden JSON POST kabul etmeli ve yanıtında işlem durumunu bildirmeli. Yalnızca güvendiğiniz sağlayıcıya ait adresi kullanın.</Alert>
              <TextField label="HTTPS adresi" value={url} error={!!url && !validEndpoint(url.trim())}
                inputProps={{ maxLength: 512, autoCapitalize: 'none' }} placeholder="https://sms.firma.com/v1/send"
                helperText="Adres içine anahtar veya sorgu parametresi eklemeyin."
                onChange={e => { setUrl(e.target.value); setSecret(''); }} />
              <TextField select label="Kimlik doğrulama" SelectProps={{ native: true }} value={auth}
                onChange={e => { setAuth(e.target.value as typeof auth); setSecret(''); setUser(''); }}>
                {Object.entries(authLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </TextField>
              <TextField select label="Numara biçimi" SelectProps={{ native: true }} value={numberFormat}
                onChange={e => setFormat(e.target.value as typeof numberFormat)}>
                {Object.entries(formats).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </TextField>
              <Typography variant="subtitle2">JSON alan eşleştirmesi</Typography>
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                {(Object.keys(fields) as Field[]).map(field => <TextField key={field} label={fieldLabels[field]}
                  value={fields[field]} inputProps={{ maxLength: 40, autoCapitalize: 'none' }} error={!isField(fields[field])}
                  onChange={e => setFields({ ...fields, [field]: e.target.value })} />)}
              </Box>
              {!fieldsOK && <Alert severity="error">Alıcı, mesaj ve başlık için farklı adlar girin. Harfle başlayın ve yalnızca Latin harfleri, rakam veya alt çizgi kullanın.</Alert>}
              <TextField label="Başarı değeri" value={successValue} error={!responseOK} inputProps={{ maxLength: 80 }}
                onChange={e => setSuccessValue(e.target.value)} helperText="Yanıttaki durum alanının bu değere eşit olması gerekir." />
              {fieldsOK && <Box sx={{ p:1.5, bgcolor:'action.hover', borderRadius:1 }}>
                <Typography variant="subtitle2">Örnek istek gövdesi</Typography>
                <Box component="pre" sx={{ m:0, mt:1, whiteSpace:'pre-wrap', overflowWrap:'anywhere' }}>
                  {JSON.stringify({ [fields.toField]: formats[numberFormat], [fields.textField]: 'Örnek ileti', [fields.fromField]: from.trim() || 'FIRMA' }, null, 2)}
                </Box>
              </Box>}
            </>}
            {(smtp || (http && auth === 'basic')) && <TextField label={smtp ? 'SMTP kullanıcı adı' : 'API kullanıcı adı'}
              value={user} inputProps={{ maxLength: smtp ? 254 : 120, autoCapitalize: 'none' }} error={!!user && !validAccount}
              helperText="Latin harfleri, rakamlar ve @ . _ + - işaretleri kullanılabilir."
              onChange={e => { setUser(e.target.value); setSecret(''); }} />}
            {!mail && <TextField label="Günlük doğrulama sınırı" value={limit} onChange={(e) => setLimit(e.target.value)}
              inputProps={{ inputMode: 'numeric', maxLength: 6 }} helperText="Tüm müşteriler için günde 1 ile 100.000 arasında kod." />}
            <TextField label={smtp ? 'SMTP parolası' : driver === 'netgsm' ? 'Netgsm API parolası' : http && auth === 'basic' ? 'API parolası' : 'API anahtarı'} type="password" autoComplete="new-password" value={secret}
              inputProps={{ maxLength: 512 }} onChange={(e) => setSecret(e.target.value)} error={!!secret && !secretOK} helperText={secret && !secretOK ? 'Boşlukları veya geçersiz karakterleri kontrol edin.' : needSecret ? 'Bu sağlayıcı için gerekli.' : 'Boş bırakırsanız mevcut bilgi korunur.'} />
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
    <DialogActions sx={{ flexDirection: 'column', alignItems: 'stretch', gap: 1, px: 3, pb: 2, pt: 1.5, borderTop: 1, borderColor: 'divider',
      '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      {shownHint && <Typography id="channel-hint" variant="body2" color="text.secondary" role="status">{shownHint}</Typography>}
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column-reverse', sm: 'row' }, gap: 1, justifyContent: 'flex-end',
        '& .MuiButton-root': { width: { xs: '100%', sm: 'auto' }, whiteSpace: 'normal' } }}>
        <Button onClick={close} disabled={saving}>Vazgeç</Button>
        {review && <Button disabled={saving} onClick={() => setReview(false)}>Geri</Button>}
        {draftTest && !review && <Button disabled={saving} onClick={() => setDraftTest(false)}>Ayarlara dön</Button>}
        {!sending && !review && enabled && <Button variant="outlined" disabled={!readyDraft || stale || saving}
          onClick={() => { setError(''); setDraftSent(false); setRecipient(''); setDraftTest(true); }}>Deneme gönder</Button>}
        <Button variant="contained" disabled={!valid || saving || stale} aria-describedby={shownHint ? 'channel-hint' : undefined}
          onClick={() => review ? void save() : setReview(true)}>{primaryLabel}</Button>
      </Box>
    </DialogActions>
  </Dialog>;
}
