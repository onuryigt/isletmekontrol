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

const longDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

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
            Kişisel verilerim
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            Adınız, iletişim bilgileriniz, onayladığınız metinler ve üye olduğunuz her hesaptaki vardiya, mesai, görev, izin ve bildirim kayıtlarınız tek bir JSON
            dosyasında. KVKK kapsamında verilerinizin bir kopyasını istediğiniz zaman alabilirsiniz.
          </Typography>
          <DownloadButton path="/me/export" fallbackName="kisisel-verilerim.json" label="Verilerimi indir" />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Kullanıcı hesabımı sil
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            Adınız, e-postanız ve telefonunuz silinir, bütün işletmelerdeki üyeliğiniz kapanır ve bir daha giriş yapamazsınız. İşyerlerinin yasal olarak saklaması
            gereken mesai kayıtları adınız olmadan kalır. Sahibi olduğunuz bir hesap varsa önce o hesabı kapatmanız ya da sahipliği devretmeniz gerekir.
          </Typography>
          <Button color="error" variant="outlined" onClick={() => setOpen(true)}>
            Hesabımı sil
          </Button>
        </CardContent>
      </Card>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            remove.mutate();
          }}
        >
          <DialogTitle>Kullanıcı hesabınız silinsin mi?</DialogTitle>
          <DialogContent>
            <ErrorAlert error={remove.error} />
            <DialogContentText sx={{ mb: 2 }}>Bu işlem geri alınamaz. Onaylamak için parolanızı yazın.</DialogContentText>
            <TextField
              type="password"
              label="Parola"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              fullWidth
              required
              autoFocus
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Vazgeç</Button>
            <Button type="submit" color="error" variant="contained" disabled={!password || remove.isPending}>
              Kalıcı olarak sil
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
            Hesabın bütün verisi
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>
            İşletmeler, şubeler, kişiler, roller, vardiyalar, mesai kayıtları, görevler, izinler, abonelik ve işlem kayıtları tek bir JSON dosyasında. Parolalar
            ve gizli anahtarlar dosyaya girmez.
          </Typography>
          <DownloadButton path="/account/export" fallbackName="hesap-verisi.json" label="Hesap verisini indir" />
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="h6" component="h2" gutterBottom>
            Hesabı kapat
          </Typography>
          <ErrorAlert error={closure.error ?? cancel.error} />
          {closure.isPending ? (
            <Loading />
          ) : c?.requested ? (
            <>
              <Alert severity="warning" sx={{ mb: 2 }}>
                {c.requestedBy ? `${c.requestedBy} hesabı kapatma talebinde bulundu. ` : 'Hesap kapatılıyor. '}
                Hesap ve bütün verileri {c.deletionScheduledFor ? longDate.format(new Date(c.deletionScheduledFor)) : 'bekleme süresi sonunda'} tarihinde kalıcı
                olarak silinecek. O güne kadar hesap salt okunur ve talebi geri alabilirsiniz.
              </Alert>
              <Button variant="contained" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                Kapatma talebini geri al
              </Button>
            </>
          ) : (
            <>
              <Typography color="text.secondary" sx={{ mb: 2 }}>
                Talepten sonra hesap {c?.graceDays ?? 30} gün salt okunur kalır, abonelik yenilenmez, ekibinize bildirim gider. Süre sonunda hesap ve bütün verileri
                kalıcı olarak silinir. Bu süre içinde talebi geri alabilirsiniz. Önce verileri indirmenizi öneririz.
              </Typography>
              <Button color="error" variant="outlined" onClick={() => setOpen(true)}>
                Hesabı kapat
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <AuditLogCard />

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <Box
          component="form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            request.mutate();
          }}
        >
          <DialogTitle>Hesap kapatılsın mı?</DialogTitle>
          <DialogContent>
            <ErrorAlert error={request.error} />
            <DialogContentText sx={{ mb: 2 }}>
              Onaylamak için hesabın adını (<b>{name}</b>) ve parolanızı yazın.
            </DialogContentText>
            <Stack spacing={2}>
              <TextField label="Hesabın adı" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} fullWidth required autoFocus />
              <TextField type="password" label="Parola" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} fullWidth required />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Vazgeç</Button>
            <Button type="submit" color="error" variant="contained" disabled={!password || !confirmName.trim() || request.isPending}>
              Kapatma talebi ver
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
          İşlem kayıtları
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 1 }}>
          Roller, kişiler, mesai düzeltmeleri, izin kararları, abonelik ve veri indirme gibi önemli işlemler kimin ne zaman yaptığıyla birlikte kaydedilir. Bu kayıtlar
          değiştirilemez.
        </Typography>
        <ErrorAlert error={log.error} />
        {log.isPending ? (
          <Loading />
        ) : items.length === 0 ? (
          <Typography color="text.secondary">Henüz kayıt yok.</Typography>
        ) : (
          <List dense aria-label="İşlem kayıtları">
            {items.map((a) => (
              <ListItem key={a.id} disableGutters divider>
                <ListItemText primary={a.label} secondary={`${fmtDateTime(a.createdAt)} · ${a.actor?.fullName ?? 'Sistem'}`} />
              </ListItem>
            ))}
          </List>
        )}
        {log.hasNextPage && (
          <Button onClick={() => void log.fetchNextPage()} disabled={log.isFetchingNextPage} sx={{ mt: 1 }}>
            Daha eski kayıtlar
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
