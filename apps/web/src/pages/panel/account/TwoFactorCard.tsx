/**
 * u-merkez G10: Hesabım > Güvenlik içinde iki adımlı doğrulama. Kurulum
 * (parola → QR kod / anahtar → doğrulayıcı kodu → yedek kodlar bir kez),
 * yedek kodları yenileme, kapatma ve "bu cihazı hatırla" ile hatırlanan
 * cihazlar. Rolü zorunlu kılan hesaplar üstte uyarıyla gösterilir.
 */
import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt: string | null;
  setupPending: boolean;
  backupCodesLeft: number;
  trustedDevices: { id: string; label: string | null; ip: string | null; createdAt: string; lastUsedAt: string; expiresAt: string }[];
  requiredBy: { accountId: string; accountName: string; roleName: string }[];
}

interface SetupResponse {
  secret: string;
  otpauthUri: string;
  qrSvg: string;
}

const KEY = 'my-two-factor';

function useInvalidate() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: [KEY] }), qc.invalidateQueries({ queryKey: ['my-security-events'] }), qc.invalidateQueries({ queryKey: ['my-sessions'] }), qc.invalidateQueries({ queryKey: ['access'] })]);
}

export function TwoFactorCard() {
  const { api, token } = useSession();
  const status = useQuery({ queryKey: [KEY, token], queryFn: () => api.get<TwoFactorStatus>('/me/two-factor', { account: false }) });
  const invalidate = useInvalidate();
  const [dialog, setDialog] = useState<'setup' | 'disable' | 'renew' | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const removeDevice = useMutation({ networkMode: 'always', mutationFn: (id: string) => api.delete(`/me/two-factor/devices/${id}`, { account: false }), onSuccess: () => invalidate() });
  const s = status.data;

  return (
    <Card>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6" component="h2">
            {t('İki adımlı doğrulama')}
          </Typography>
          {s && <Chip size="small" color={s.enabled ? 'success' : 'default'} label={s.enabled ? t('Açık|anahtar') : t('Kapalı|anahtar')} />}
        </Stack>
        <ErrorAlert error={status.error} />
        {status.isPending && <Loading />}
        {s && (
          <Stack spacing={2}>
            {!s.enabled && s.requiredBy.length > 0 && (
              <Alert severity="warning">
                {t('{hesaplar} hesabında rolünüz için iki adımlı doğrulama zorunlu. Açmadan o hesaba giremezsiniz.', { hesaplar: s.requiredBy.map((r) => `${r.accountName} (${r.roleName})`).join(', ') })}
              </Alert>
            )}
            <Typography color="text.secondary">
              {s.enabled
                ? t('{fmtDateTime} tarihinden beri açık. Girişte parolanın ardından telefonunuzdaki doğrulayıcı uygulamanın 6 haneli kodu sorulur. Kalan yedek kod: {backupCodesLeft}.', { fmtDateTime: fmtDateTime(s.enabledAt!), backupCodesLeft: s.backupCodesLeft })
                : t('Parolanız ele geçse bile hesabınıza girilemesin: girişte telefonunuzdaki doğrulayıcı uygulamanın (Google Authenticator, Microsoft Authenticator, 1Password vb.) ürettiği kod da sorulur.')}
            </Typography>
            {s.enabled && s.backupCodesLeft <= 2 && <Alert severity="warning">{t('Yedek kodunuz azaldı. Telefonunuzu kaybederseniz girebilmek için yedek kodları yenileyin.')}</Alert>}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {s.enabled ? (
                <>
                  <Button variant="outlined" onClick={() => setDialog('renew')}>
                    {t('Yedek kodları yenile')}
                  </Button>
                  <Button color="error" onClick={() => setDialog('disable')}>
                    {t('Kapat')}
                  </Button>
                </>
              ) : (
                <Button variant="contained" onClick={() => setDialog('setup')}>
                  {t('İki adımlı doğrulamayı aç')}
                </Button>
              )}
            </Stack>
            {s.enabled && (
              <Box>
                <Typography variant="subtitle2">{t('Hatırlanan cihazlar')}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {t('Girişte "Bu cihazı hatırla" seçilen cihazlarda 30 gün kod sorulmaz.')}
                </Typography>
                <ErrorAlert error={removeDevice.error} />
                {s.trustedDevices.length === 0 ? (
                  <Typography variant="body2" sx={{ mt: 1 }}>
                    {t('Hatırlanan cihaz yok.')}
                  </Typography>
                ) : (
                  <List dense aria-label={t('Hatırlanan cihazlar')}>
                    {s.trustedDevices.map((d) => (
                      <ListItem
                        key={d.id}
                        disableGutters
                        secondaryAction={
                          <Button size="small" onClick={() => removeDevice.mutate(d.id)} disabled={removeDevice.isPending}>
                            {t('Kaldır')}
                          </Button>
                        }
                      >
                        <ListItemText primary={d.label ?? t('Bilinmeyen cihaz')} secondary={t('Son kullanım {kullanim} · {bitis} tarihine kadar', { kullanim: fmtDateTime(d.lastUsedAt), bitis: fmtDateTime(d.expiresAt) }) + (d.ip ? ` · ${d.ip}` : '')} />
                      </ListItem>
                    ))}
                  </List>
                )}
              </Box>
            )}
          </Stack>
        )}
      </CardContent>
      {dialog === 'setup' && (
        <SetupDialog
          onClose={() => setDialog(null)}
          onDone={(c) => {
            setDialog(null);
            setCodes(c);
            void invalidate();
          }}
        />
      )}
      {(dialog === 'disable' || dialog === 'renew') && (
        <ConfirmCodeDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onDone={(c) => {
            setDialog(null);
            if (c) setCodes(c);
            void invalidate();
          }}
        />
      )}
      {codes && <BackupCodesDialog codes={codes} onClose={() => setCodes(null)} />}
    </Card>
  );
}

function SetupDialog({ onClose, onDone }: { onClose(): void; onDone(codes: string[]): void }) {
  const { api } = useSession();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const start = useMutation({ networkMode: 'always', mutationFn: () => api.post<SetupResponse>('/me/two-factor/setup', { password }, { account: false }) });
  const confirm = useMutation({
    networkMode: 'always',
    mutationFn: () => api.post<{ backupCodes: string[] }>('/me/two-factor/confirm', { code: code.replace(/\s/g, '') }, { account: false }),
    onSuccess: (r) => onDone(r.backupCodes),
  });
  const setup = start.data;

  return (
    <Dialog open onClose={start.isPending || confirm.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('İki adımlı doğrulamayı aç')}</DialogTitle>
      {!setup ? (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <DialogContent>
            <ErrorAlert error={start.error} />
            <Typography sx={{ mb: 2 }}>{t('Devam etmek için parolanızı girin.')}</Typography>
            <TextField label={t('Parola')} type="password" autoComplete="current-password" fullWidth value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={start.isPending || confirm.isPending}>{t('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={!password || start.isPending}>
              {t('Devam')}
            </Button>
          </DialogActions>
        </form>
      ) : (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            confirm.mutate();
          }}
        >
          <DialogContent>
            <ErrorAlert error={confirm.error} />
            <Typography sx={{ mb: 1 }}>{t('1. Telefonunuzdaki doğrulayıcı uygulamayla bu kodu okutun.')}</Typography>
            <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1 }}>
              <img src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qrSvg)}`} alt={t('Doğrulayıcı uygulama için QR kod')} width={200} height={200} />
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {t('Okutamıyorsanız anahtarı elle girin:')}{' '}<Box component="code" sx={{ wordBreak: 'break-all' }} data-testid="totp-secret">{setup.secret}</Box>
            </Typography>
            <Typography sx={{ mb: 1 }}>{t('2. Uygulamanın gösterdiği 6 haneli kodu yazın.')}</Typography>
            <TextField
              label={t('Doğrulama kodu')}
              inputMode="numeric"
              autoComplete="one-time-code"
              fullWidth
              value={code}
              onChange={(e) => setCode(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 7 } }}
              autoFocus
            />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t('Açılınca bu cihaz dışındaki oturumlarınız kapanır.')}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={start.isPending || confirm.isPending}>{t('Vazgeç')}</Button>
            <Button type="submit" variant="contained" disabled={code.replace(/\s/g, '').length !== 6 || confirm.isPending}>
              {t('Aç')}
            </Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}

function ConfirmCodeDialog({ mode, onClose, onDone }: { mode: 'disable' | 'renew'; onClose(): void; onDone(codes: string[] | null): void }) {
  const { api } = useSession();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const run = useMutation({
    networkMode: 'always',
    mutationFn: () =>
      mode === 'disable'
        ? api.post<{ enabled: false; blockedAccounts: number }>('/me/two-factor/disable', { password, code }, { account: false }).then(() => null)
        : api.post<{ backupCodes: string[] }>('/me/two-factor/backup-codes', { password, code }, { account: false }).then((r) => r.backupCodes),
    onSuccess: (r) => onDone(r),
  });
  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <DialogTitle>{mode === 'disable' ? t('İki adımlı doğrulamayı kapat') : t('Yedek kodları yenile')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={run.error} />
          <Typography sx={{ mb: 2 }}>
            {mode === 'disable'
              ? t('Kapatınca girişte yalnız parola sorulur ve hatırlanan cihazlar silinir. Rolünüz için zorunlu olan hesaplara giremezsiniz.')
              : t('Eski yedek kodlar geçersiz olur; yenileri yalnız bir kez gösterilir.')}
          </Typography>
          <Stack spacing={2}>
            <TextField label={t('Parola')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            <TextField label={t('Doğrulama kodu ya da yedek kod')} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={run.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color={mode === 'disable' ? 'error' : 'primary'} disabled={!password || !code || run.isPending}>
            {mode === 'disable' ? t('Kapat') : t('Yenile')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function BackupCodesDialog({ codes, onClose }: { codes: string[]; onClose(): void }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t('Yedek kodlarınız')}</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Bu kodlar yalnız şimdi gösteriliyor. Güvenli bir yere yazın; telefonunuz yanınızda değilken her biri bir kez giriş için kullanılabilir.')}
        </Alert>
        <Box component="ul" aria-label={t('Yedek kodlar')} sx={{ fontFamily: 'monospace', columns: 2, pl: 3, m: 0 }}>
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}>{t('Kopyala')}</Button>
        <Button variant="contained" onClick={onClose}>
          {t('Yazdım, kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
