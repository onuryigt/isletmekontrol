/**
 * "Bu sayfayı neden göremiyorum?" (üstünlük turu, kabuk 80). Yetkisi ya da
 * modülü olmadığı için açamadığı sayfaya bağlantıyla gelen kişi panele
 * döner ama sessizce değil: panelin başında hangi sayfanın neden
 * açılmadığı sunucunun gözünden (rolü, gereken izin, kapalı modül)
 * anlatılır ve hesap sahibine tek dokunuşla, isteğe bağlı notla erişim
 * isteği gönderebilir. Sunucu yetkisi zaten olanın, sahibin ve 24 saat
 * içinde tekrarlanan isteği göndermez.
 */
import CloseIcon from '@mui/icons-material/Close';
import LockIcon from '@mui/icons-material/LockOutlined';
import { Alert, Box, Button, Card, CardContent, IconButton, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { useSession } from '../../../lib/session';
import { NAV_GROUPS } from '../PanelLayout';
import { t } from '../../../i18n';

export interface AccessNeed {
  permissions: string[];
  module?: string | null;
  ownerOnly?: boolean;
}

interface Explanation {
  roleName: string;
  reasons: { code: 'PERMISSION' | 'MODULE' | 'OWNER_ONLY'; text: string }[];
  canRequest: boolean;
  blockedBy: 'ALREADY_HAS' | 'IS_OWNER' | 'OWNER_ONLY' | null;
}

/** Adresin menüdeki adı (en uzun eşleşen menü satırı); yoksa adresin kendisi. */
export function pageLabel(pathname: string): string {
  let best: { to: string; label: string } | null = null;
  for (const g of NAV_GROUPS) {
    for (const i of g.items) {
      const to = i.to.split('?')[0];
      // Genel bakış (/panel) yalnız tam adreste eşleşir; yoksa her sayfa ona düşerdi.
      const match = pathname === to || (to !== '/panel' && pathname.startsWith(`${to}/`));
      if (match && (!best || to.length > best.to.length)) best = { to, label: i.label };
    }
  }
  return best?.label ?? pathname;
}

/**
 * Modül kapalı uyarısının altında (hesap ayarı izni olmayana): yalnız istek
 * düğmesi; neden zaten uyarıda yazılı.
 */
export function AccessRequestButton({ need }: { need: AccessNeed }) {
  const { api } = useSession();
  const { pathname } = useLocation();
  const request = useMutation({
    mutationFn: () => api.post<{ sent: boolean; reason: 'RECENT' | null }>('/notifications/access-request', { ...need, path: pathname, label: pageLabel(pathname) }),
  });
  if (request.data?.sent) return <Alert severity="success" sx={{ mt: 1.5 }}>{t('İsteğiniz hesap sahibine bildirim olarak gitti.')}</Alert>;
  if (request.data) return <Alert severity="info" sx={{ mt: 1.5 }}>{t('Bu sayfa için son 24 saatte zaten istek gönderdiniz.')}</Alert>;
  return (
    <Box sx={{ mt: 1.5 }}>
      <ErrorAlert error={request.error} />
      <Button variant="outlined" size="small" disabled={request.isPending} onClick={() => request.mutate()}>
        {t('Hesap sahibinden açmasını iste')}
      </Button>
    </Box>
  );
}

/** Yetkisiz sayfadan dönüşte adres durumunda taşınan bilgi (routes.tsx Denied). */
export interface DeniedState {
  from: string;
  need: AccessNeed;
}

export function deniedOf(state: unknown): DeniedState | null {
  const d = (state as { denied?: DeniedState } | null)?.denied;
  return d && typeof d.from === 'string' && d.from.startsWith('/panel') && Array.isArray(d.need?.permissions) ? d : null;
}

/** Panelin başında: az önce açılamayan sayfa varsa nedenini anlatır. */
export function DeniedNotice() {
  const location = useLocation();
  const navigate = useNavigate();
  const denied = deniedOf(location.state);
  if (!denied) return null;
  const close = () => navigate(location.pathname + location.search, { replace: true, state: null });
  return <NoAccess key={denied.from} need={denied.need} pathname={denied.from} onClose={close} />;
}

export function NoAccess({ need, pathname, onClose }: { need: AccessNeed; pathname: string; onClose(): void }) {
  const { api, accountId, accounts, selectAccount } = useSession();
  const navigate = useNavigate();
  const others = accounts.filter((a) => a.id !== accountId);
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLocaleLowerCase('tr');
  const found = others.filter((a) => a.name.toLocaleLowerCase('tr').includes(wanted));
  const label = pageLabel(pathname);
  const [note, setNote] = useState('');
  const why = useQuery({
    queryKey: ['access-explain', accountId, need.permissions.join(','), need.module ?? '', !!need.ownerOnly],
    queryFn: () => api.post<Explanation>('/notifications/access-explain', need),
    enabled: !!accountId,
  });
  const request = useMutation({
    mutationFn: () =>
      api.post<{ sent: boolean; reason: 'RECENT' | null }>('/notifications/access-request', {
        ...need,
        path: pathname,
        label,
        note: note.trim() || null,
      }),
  });

  return (
    <Box component="section" aria-label={t('Bu sayfayı neden göremiyorum?')} sx={{ maxWidth: 640, mb: 2 }}>
      <Card variant="outlined">
        <CardContent>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            <LockIcon color="action" aria-hidden sx={{ mt: 0.5 }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h6" component="h2" gutterBottom sx={{ overflowWrap: 'anywhere' }}>
                {t('"{label}" sayfasını açamıyorsunuz', { label })}
              </Typography>
              {why.isPending ? (
                <Loading label={t('Neden açılamadığına bakılıyor')} />
              ) : why.isError ? (
                <ErrorAlert error={why.error} />
              ) : (
                <>
                  <Typography variant="subtitle2" component="h3">
                    {t('Neden göremiyorum?')}
                  </Typography>
                  <Box component="ul" sx={{ mt: 0.5, mb: 2, pl: 2.5 }}>
                    {why.data.reasons.map((r) => (
                      <Typography component="li" variant="body2" key={r.code + r.text}>
                        {r.text}
                      </Typography>
                    ))}
                    {why.data.reasons.length === 0 && (
                      <Typography component="li" variant="body2">
                        {t('Bu sayfa için gerekenler sizde var; sayfayı yenileyip yeniden deneyin.')}
                      </Typography>
                    )}
                  </Box>
                  {request.data?.sent ? (
                    <Alert severity="success">{t('İsteğiniz hesap sahibine bildirim olarak gitti. Erişim verilince bu sayfa menünüzde görünür.')}</Alert>
                  ) : request.data && !request.data.sent ? (
                    <Alert severity="info">{t('Bu sayfa için son 24 saatte zaten istek gönderdiniz. Hesap sahibinin yanıtını bekleyin.')}</Alert>
                  ) : why.data.canRequest ? (
                    <Stack spacing={1.5}>
                      <TextField
                        label={t('Hesap sahibine not (isteğe bağlı)')}
                        value={note}
                        onChange={(e) => setNote(e.target.value.slice(0, 300))}
                        multiline
                        minRows={2}
                        size="small"
                        helperText={`${note.length}/300`}
                      />
                      <ErrorAlert error={request.error} />
                      <Box>
                        <Button variant="contained" disabled={request.isPending} onClick={() => request.mutate()}>
                          {request.isPending ? t('Gönderiliyor…') : t('Hesap sahibinden erişim iste')}
                        </Button>
                      </Box>
                    </Stack>
                  ) : null}
                </>
              )}
              {others.length > 0 && (
                <Box sx={{ mt: 2 }}>
                  <Typography variant="subtitle2" component="h3">
                    {t('Yanlış işletmede olabilirsiniz')}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    {t('Kayıtlı olduğunuz başka bir işletmeye geçin.')}
                  </Typography>
                  {others.length > 5 && (
                    <TextField type="search" size="small" fullWidth label={t('İşletme ara')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ mb: 1.5 }} />
                  )}
                  {found.length === 0 && (
                    <Typography variant="body2" role="status" sx={{ mb: 1 }}>
                      {t('Bu ada uyan işletme yok.')}
                    </Typography>
                  )}
                  <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                    {found.slice(0, 5).map((a) => (
                      <Button
                        key={a.id}
                        variant="outlined"
                        sx={{ minHeight: 44, overflowWrap: 'anywhere' }}
                        onClick={() => {
                          selectAccount(a.id);
                          navigate('/', { replace: true });
                        }}
                      >
                        {a.name}
                      </Button>
                    ))}
                    {others.length > 5 && (
                      <Button sx={{ minHeight: 44 }} component={RouterLink} to="/hesaplar">
                        {t('Bütün işletmelerim')}
                      </Button>
                    )}
                  </Stack>
                </Box>
              )}
            </Box>
            <IconButton aria-label={t('Açıklamayı kapat')} size="small" onClick={onClose} sx={{ mt: -0.5 }}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
