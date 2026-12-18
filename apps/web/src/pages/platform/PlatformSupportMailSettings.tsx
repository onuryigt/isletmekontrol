import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { ErrorAlert } from '../../components/common';
import { usePlatform, usePlatformMe, usePlatformQuery } from './platformApi';

const url = '/platform/support-mail-settings';
interface Settings {
  revision: number;
  managed: boolean;
  unreadable?: boolean;
  teamEmail: string;
  replyAddress: string;
  driver: 'webhook' | 'none';
  secretConfigured: boolean;
}

export function PlatformSupportMailSettings() {
  const me = usePlatformMe();
  const [savedNotice, setSavedNotice] = useState(false);
  const admin = me.data?.isPlatformAdmin && me.data.role === 'ADMIN';
  const query = usePlatformQuery<Settings>(['support-mail-settings'], url, admin);
  if (!admin) return null;
  return <Card variant="outlined" sx={{ p: { xs: 2, md: 3 }, mt: 2 }} component="section" aria-label="Destek postası">
    <ErrorAlert error={query.error} />
    {savedNotice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSavedNotice(false)}>Destek postası güncellendi.</Alert>}
    {query.data && <SettingsForm key={query.data.revision} saved={query.data} onSave={() => setSavedNotice(true)} />}
  </Card>;
}

function SettingsForm({ saved, onSave }: { saved: Settings; onSave(): void }) {
  const platform = usePlatform();
  const qc = useQueryClient();
  const [team, setTeam] = useState(saved.teamEmail);
  const [reply, setReply] = useState(saved.replyAddress);
  const [enabled, setEnabled] = useState(saved.driver === 'webhook');
  const [secret, setSecret] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = (!enabled || (reply.trim() && (secret ? /^[A-Za-z0-9_-]{32,256}$/.test(secret) : saved.secretConfigured))) &&
    reason.trim().length >= 8 && !(secret && reason.includes(secret));
  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await platform.put<Settings>(url, {
        revision: saved.revision, teamEmail: team.trim(), driver: enabled ? 'webhook' : 'none',
        replyAddress: enabled ? reply.trim() : '', ...(enabled && secret ? { secret } : {}), reason: reason.trim(),
      });
      setSecret('');
      setReason('');
      setReview(false);
      onSave();
      qc.setQueryData(['platform', 'support-mail-settings'], next);
      void qc.invalidateQueries({ queryKey: ['platform', 'audit'] });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409
        ? 'Ayarlar değişti. Sayfayı yenileyip tekrar deneyin.'
        : 'Ayarlar kaydedilemedi. Ekip ve yanıt adresleri ile gelen posta anahtarını kontrol edin.');
      setReview(false);
    } finally {
      setBusy(false);
    }
  }

  return <Stack spacing={2}>
    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
      <Typography variant="h6" component="h2">Destek postası</Typography>
      <Chip size="small" label={saved.managed ? 'Panel · sürüm ' + saved.revision : 'Sunucu ayarları'} />
      <Chip size="small" color={saved.driver === 'webhook' ? 'success' : 'default'} label={saved.driver === 'webhook' ? 'E-posta yanıtları açık' : 'Yanıtlar panelden'} />
    </Stack>
    {saved.unreadable && <Alert severity="error">Kayıtlı ayarlar çözülemedi. Ekip bildirimleri ve gelen posta durduruldu. Ekip adresini yeniden girin. E-postayla yanıt için yanıt adresini ve yeni bir anahtarı kaydedin.</Alert>}
    <Typography color="text.secondary" variant="body2">Yeni talepler için ekip bildirimlerini ve müşterilerin e-postayla verdiği yanıtları yönetin. Gönderim için e-posta kanalını ayrıca yapılandırın.</Typography>
    <TextField type="email" label="Ekip e-postası" value={team} onChange={e => setTeam(e.target.value)}
      helperText="Tüm müşterilerin yeni talepleri bu adrese gider. Bildirimleri durdurmak için boş bırakın." />
    <FormControlLabel control={<Switch checked={enabled} onChange={e => { setEnabled(e.target.checked); setSecret(''); }} />}
      label="E-postayla gelen yanıtı destek talebine ekle" />
    {enabled && <>
      <Box sx={{ bgcolor: 'action.hover', p: 1.5, borderRadius: 1.5, overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2">Gelen posta sağlayıcısında tanımlayın</Typography>
        <Typography component="code" variant="body2">POST {window.location.origin}/api/support/inbound-email</Typography>
        <Typography variant="body2">Anahtarı X-Support-Inbound-Secret başlığında gönderin. JSON gövdesi to, from ve text alanlarını içermeli. Sağlayıcı, + işaretinden sonraki talep kodunu korumalı.</Typography>
      </Box>
      <TextField type="email" label="Yanıt adresi" value={reply} onChange={e => setReply(e.target.value)}
        helperText="Örneğin destek@firma.com. @ işaretinden önce en çok 11 karakter olabilir." />
      <TextField label="Gelen posta anahtarı" type="password" autoComplete="new-password" value={secret} onChange={e => setSecret(e.target.value)}
        helperText={(saved.secretConfigured ? 'Değiştirmiyorsanız boş bırakın. ' : '') + '32–256 karakter. Harf, rakam, alt çizgi veya kısa çizgi kullanın.'} />
    </>}
    <TextField label="Destek postası değişiklik nedeni" value={reason} inputProps={{ maxLength: 200 }} onChange={e => setReason(e.target.value)}
      helperText="İşlem kaydına yazılır. En az 8 karakter girin, anahtar eklemeyin." />
    {error && <Alert severity="error">{error}</Alert>}
    <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={!valid || busy} onClick={() => setReview(true)}>Destek postasını gözden geçir</Button>
    {review && <Dialog open onClose={busy ? undefined : () => setReview(false)} maxWidth="sm" fullWidth>
      <DialogTitle>Destek postasını güncelle</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
          <Alert severity="warning">{team.trim() ? 'Tüm müşterilerin yeni destek talebi içeriği ve açan kişinin adı ' + team.trim() + ' adresine gönderilecek. Adresin yetkili ekibe ait olduğunu doğrulayın.' : 'Ekibe yeni talep e-postası gönderilmeyecek.'}</Alert>
          <Typography>{enabled ? 'Müşteri yanıtları ' + reply.trim() + ' üzerinden kabul edilecek.' : 'E-postayla gelen yanıtlar kapatılacak. Panelde saklanan anahtar silinecek.'}</Typography>
          {enabled && secret && <Typography>Yeni anahtar hemen geçerli olacak. Sağlayıcı tarafındaki anahtarı da güncelleyin.</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setReview(false)}>Vazgeç</Button>
        <Button variant="contained" disabled={busy} onClick={() => void save()}>Onayla ve kaydet</Button>
      </DialogActions>
    </Dialog>}
  </Stack>;
}
