import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { AuditPage, ClosureStatus } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { PhoneSettingsCard } from '../../components/PhoneVerification';
import { saveBlob } from '../../lib/download';
import { fmtDateTime } from '../../lib/format';
import { useAccess, useSession } from '../../lib/session';
import { dateFormat, t } from '../../i18n';

const MARK = '\u0000';

function withBold(sentence: string, value: string) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}<b>{value}</b>{after}</>;
}

const longDate = { format: (d: Date) => dateFormat({ day: 'numeric', month: 'long', year: 'numeric' }).format(d) };

/** Dosya indirme düğmesi: hata olursa altında gösterir. */
function DownloadButton({ path, fallbackName, label }: { path: string; fallbackName: string; label: string }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Box>
      <ErrorAlert error={error} />
      <Button
        variant="outlined"
        startIcon={<DownloadIcon />}
        disabled={busy}
        onClick={async () => {
          setError(null);
          setBusy(true);
          try {
            const out = await api.download(path, fallbackName);
            saveBlob(out.blob, out.filename);
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </Button>
    </Box>
  );
}

/** Herkes için: kişisel verilerin dökümü ve kendi kullanıcı hesabını silme. */
export function MyDataSection() {
  const { api, logout } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const remove = useMutation({
    mutationFn: () => api.post('/me/delete', { password }),
    onSuccess: () => {
      logout();
      navigate('/giris', { replace: true });
    },
  });

  return (
    <Stack spacing={2}>
      <PhoneSettingsCard />
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {t('Kişisel verilerim')}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t('Adınız, iletişim bilgileriniz, onayladığınız metinler ve üye olduğunuz her hesaptaki vardiya, mesai, görev, izin ve bildirim kayıtlarınız tek bir JSON dosyasında. KVKK kapsamında verilerinizin bir kopyasını istediğiniz zaman alabilirsiniz.')}
          </Typography>
          <DownloadButton path="/me/export" fallbackName="kisisel-verilerim.json" label={t('Verilerimi indir')} />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {t('Kullanıcı hesabımı sil')}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t('Adınız, e-postanız ve telefonunuz silinir, bütün işletmelerdeki üyeliğiniz kapanır ve bir daha giriş yapamazsınız. İşyerlerinin yasal olarak saklaması gereken mesai kayıtları adınız olmadan kalır. Sahibi olduğunuz bir hesap varsa önce o hesabı kapatmanız ya da sahipliği devretmeniz gerekir.')}
          </Typography>
          <Button color="error" variant="outlined" onClick={() => setOpen(true)}>
            {t('Hesabımı sil')}
          </Button>
        </CardContent>
      </Card>
      <Dialog open={open} onClose={remove.isPending ? undefined : () => setOpen(false)} maxWidth="xs" fullWidth>
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            remove.mutate();
          }}
        >
          <DialogTitle>{t('Kullanıcı hesabınız silinsin mi?')}</DialogTitle>
          <DialogContent>
            <ErrorAlert error={remove.error} />
            <DialogContentText sx={{ mb: 2 }}>{t('Bu işlem geri alınamaz. Onaylamak için parolanızı yazın.')}</DialogContentText>
            <TextField
              type="password"
              label={t('Parola')}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              fullWidth
              required
              autoFocus
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)} disabled={remove.isPending}>{t('Vazgeç')}</Button>
            <Button type="submit" color="error" variant="contained" disabled={!password || remove.isPending}>
              {t('Kalıcı olarak sil')}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}

/** Hesap sahibi için: hesabın tüm verisi, kapatma talebi ve işlem kayıtları. */
export function AccountDataSection() {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const qc = useQueryClient();
  const closure = useQuery({
    queryKey: ['closure', accountId],
    queryFn: () => api.get<ClosureStatus>('/account/closure'),
    enabled: !!accountId,
  });
  const [open, setOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [password, setPassword] = useState('');
  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: ['closure'] }), qc.invalidateQueries({ queryKey: ['access'] }), qc.invalidateQueries({ queryKey: ['billing'] })]);
  const request = useMutation({
    mutationFn: () => api.post('/account/closure', { password, confirmName }),
    onSuccess: async () => {
      setOpen(false);
      setPassword('');
      setConfirmName('');
      await refresh();
    },
  });
  const cancel = useMutation({ mutationFn: () => api.post('/account/closure/cancel'), onSuccess: refresh });
  const name = access?.account.name ?? '';
  const c = closure.data;

  return (
    <Stack spacing={2}>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {t('Hesabın bütün verisi')}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            {t('İşletmeler, şubeler, kişiler, roller, vardiyalar, mesai kayıtları, görevler, izinler, abonelik ve işlem kayıtları tek bir JSON dosyasında. Parolalar ve gizli anahtarlar dosyaya girmez.')}
          </Typography>
          <DownloadButton path="/account/export" fallbackName="hesap-verisi.json" label={t('Hesap verisini indir')} />
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            {t('Hesabı kapat')}
          </Typography>
          <ErrorAlert error={closure.error ?? cancel.error} />
          {closure.isPending ? (
            <Loading />
          ) : c?.requested ? (
            <>
              <Alert severity="warning" sx={{ mb: 2 }}>
                {c.requestedBy ? t('{kisi} hesabı kapatma talebinde bulundu.', { kisi: c.requestedBy }) : t('Hesap kapatılıyor.')}{' '}
                {c.deletionScheduledFor
                  ? t('Hesap ve bütün verileri {tarih} tarihinde kalıcı olarak silinecek. O güne kadar hesap salt okunur ve talebi geri alabilirsiniz.', { tarih: longDate.format(new Date(c.deletionScheduledFor)) })
                  : t('Hesap ve bütün verileri bekleme süresi sonunda kalıcı olarak silinecek. O güne kadar hesap salt okunur ve talebi geri alabilirsiniz.')}
              </Alert>
              <Button variant="contained" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                {t('Kapatma talebini geri al')}
              </Button>
            </>
          ) : (
            <>
              <Typography color="text.secondary" sx={{ mb: 2 }}>
                {t('Talepten sonra hesap {gun} gün salt okunur kalır, abonelik yenilenmez, ekibinize bildirim gider. Süre sonunda hesap ve bütün verileri kalıcı olarak silinir. Bu süre içinde talebi geri alabilirsiniz. Önce verileri indirmenizi öneririz.', { gun: c?.graceDays ?? 30 })}
              </Typography>
              <Button color="error" variant="outlined" onClick={() => setOpen(true)}>
                {t('Hesabı kapat')}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <AuditLogCard />

      <Dialog open={open} onClose={request.isPending ? undefined : () => setOpen(false)} maxWidth="xs" fullWidth>
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            request.mutate();
          }}
        >
          <DialogTitle>{t('Hesap kapatılsın mı?')}</DialogTitle>
          <DialogContent>
            <ErrorAlert error={request.error} />
            <DialogContentText sx={{ mb: 2 }}>
              {withBold(t('Onaylamak için hesabın adını ({ad}) ve parolanızı yazın.', { ad: MARK }), name)}
            </DialogContentText>
            <Stack spacing={2}>
              <TextField label={t('Hesabın adı')} value={confirmName} onChange={(e) => setConfirmName(e.target.value)} fullWidth required autoFocus />
              <TextField type="password" label={t('Parola')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} fullWidth required />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)} disabled={request.isPending}>{t('Vazgeç')}</Button>
            <Button type="submit" color="error" variant="contained" disabled={!password || !confirmName.trim() || request.isPending}>
              {t('Kapatma talebi ver')}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Stack>
  );
}

function AuditLogCard() {
  const { api, accountId } = useSession();
  const log = useInfiniteQuery({
    queryKey: ['audit-logs', accountId],
    queryFn: ({ pageParam }) => api.get<AuditPage>(`/account/audit-logs?limit=50${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!accountId,
  });
  const items = log.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {t('İşlem kayıtları')}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 1 }}>
          {t('Roller, kişiler, mesai düzeltmeleri, izin kararları, abonelik ve veri indirme gibi önemli işlemler kimin ne zaman yaptığıyla birlikte kaydedilir. Bu kayıtlar değiştirilemez.')}
        </Typography>
        <ErrorAlert error={log.error} />
        {log.isPending ? (
          <Loading />
        ) : items.length === 0 ? (
          <Typography color="text.secondary">{t('Henüz kayıt yok.')}</Typography>
        ) : (
          <List dense aria-label={t('İşlem kayıtları')}>
            {items.map((a) => (
              <ListItem key={a.id} disableGutters divider>
                <ListItemText primary={a.label} secondary={`${fmtDateTime(a.createdAt)} · ${a.actor?.fullName ?? t('Sistem')}`} />
              </ListItem>
            ))}
          </List>
        )}
        {log.hasNextPage && (
          <Button onClick={() => void log.fetchNextPage()} disabled={log.isFetchingNextPage} sx={{ mt: 1 }}>
            {t('Daha eski kayıtlar')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
