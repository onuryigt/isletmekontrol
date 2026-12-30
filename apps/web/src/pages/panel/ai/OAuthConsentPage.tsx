/**
 * Dış asistan bağlayıcısı onay ekranı (OAuth). Sohbet uygulamalarındaki bir
 * bağlayıcı kişiyi buraya gönderir; kişi hangi hesap, hangi veri grupları,
 * yazma izni ve süre ile bağlanacağını seçer. Onaylarsa bağlayıcıya tek
 * kullanımlık kod döner; reddederse bağlayıcıya ret bildirilir.
 *
 * Adresteki istemci adı ve dönüş adresi sunucuda imzayla doğrulanır; ekran
 * yalnız sunucunun doğruladığı bilgiyi gösterir.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { type AiCategory, type AiReadTool, type AiWriteTool, CATEGORY_LABEL } from '../../../lib/ai';
import { can } from '../../../lib/permissions';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { t } from '../../../i18n';
import { categoryBody, CategoryChoice, hasCategory, NO_CATEGORY, WriteToolChoice } from './ConnectionPermissions';

export const OAUTH_PENDING_KEY = 'ai-oauth-pending';

interface ConsentRequest {
  clientName: string;
  redirectHost: string;
  connectionsEnabled: boolean;
  maxDays: number;
  categories: AiCategory[];
  canWrite: boolean;
  denyUrl: string;
  /** Yeni sunucu: ad, grup ve araç ayrı ayrı seçilir. */
  suggestedName?: string;
  requiresCategoryChoice?: boolean;
  writeTools?: AiWriteTool[];
  readTools?: AiReadTool[];
}

export interface ConsentParams {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}

export function readConsentParams(search: string): ConsentParams | null {
  const p = new URLSearchParams(search);
  const clientId = p.get('client_id');
  const redirectUri = p.get('redirect_uri');
  const codeChallenge = p.get('code_challenge');
  if (!clientId || !redirectUri || !codeChallenge) return null;
  return { clientId, redirectUri, codeChallenge, state: p.get('state') ?? undefined };
}

/** Bağlayıcıya geri dönüş: yalnız sunucunun ürettiği adrese. */
function leave(url: string) {
  window.location.assign(url);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, bgcolor: 'background.default' }}>
      <Paper sx={{ p: { xs: 2.5, sm: 4 }, maxWidth: 520, width: '100%' }}>{children}</Paper>
    </Box>
  );
}

function ConsentForm({ params }: { params: ConsentParams }) {
  const access = useAccess();
  const req = useAccountQuery<ConsentRequest>(
    'ai-oauth-request',
    `/ai/oauth/request?${new URLSearchParams({ client_id: params.clientId, redirect_uri: params.redirectUri, ...(params.state ? { state: params.state } : {}) }).toString()}`,
    true,
    [params.clientId, params.redirectUri],
  );
  const [cats, setCats] = useState<AiCategory[]>([]);
  const [name, setName] = useState<string>();
  const [pick, setPick] = useState(NO_CATEGORY);
  const [tools, setTools] = useState<string[]>([]);
  const [write, setWrite] = useState(false);
  const [days, setDays] = useState(30);
  const approve = useAccountMutation((api, body: object) => api.post<{ redirectTo: string }>('/ai/oauth/approve', body), ['ai-connections']);

  if (req.isPending || access.isPending) return <Loading rows={4} />;
  if (req.error) return <ErrorAlert error={req.error} />;
  const r = req.data!;
  const allowed = can(access.data, 'AI_USE');
  const choose = !!r.requiresCategoryChoice;
  const label = (name ?? r.suggestedName ?? r.clientName).slice(0, 60);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(r.redirectHost);

  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h1">
        {t('{asistan} hesabınıza bağlanmak istiyor', { asistan: r.clientName })}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Onaylarsanız bu asistan sizin yetkinizle işletme verinizi okuyabilir. Bilgiler {adres} adresine gönderilir. Bağlantıyı istediğiniz an Yapay zekâ ▸ Dış asistan bağlantısı ekranından iptal edebilirsiniz.', { adres: r.redirectHost })}
      </Typography>
      {!allowed && <Alert severity="error">{t('Bu hesapta yapay zekâ kullanma yetkiniz yok.')}</Alert>}
      {!r.connectionsEnabled && <Alert severity="warning">{t('Dış asistan bağlantıları bu hesabın yapay zekâ ayarlarında kapalı. Yönetici açmadan bağlanamazsınız.')}</Alert>}
      {local && <Alert severity="warning">{t('Bu istek bu cihazdaki bir uygulamadan geliyor. Uygulamayı siz açmadıysanız reddedin.')}</Alert>}
      {choose ? (
        <>
          <TextField label={t('Bağlantı adı')} value={label} onChange={(e) => setName(e.target.value)} required />
          <CategoryChoice options={r.categories} reports={r.readTools} value={pick} onChange={setPick} />
          <WriteToolChoice tools={r.writeTools ?? []} value={tools} onChange={setTools} />
        </>
      ) : (
        <>
      <Box>
        <Typography variant="subtitle2">{t('Erişilebilecek veri grupları')}</Typography>
        <FormGroup>
          {r.categories.map((c) => (
            <FormControlLabel
              key={c}
              control={<Checkbox checked={cats.includes(c)} onChange={(e) => setCats(e.target.checked ? [...cats, c] : cats.filter((x) => x !== c))} />}
              label={t(CATEGORY_LABEL[c])}
            />
          ))}
        </FormGroup>
        <Typography variant="caption" color="text.secondary">
          {t('Hiçbiri seçilmezse bütün gruplar açılır; her durumda yalnız sizin görebildiğiniz veri.')}
        </Typography>
      </Box>
      {r.canWrite && (
        <Box>
          <FormControlLabel control={<Switch checked={write} onChange={(e) => setWrite(e.target.checked)} />} label={t('Taslak yazmaya izin ver')} />
          <Typography variant="caption" color="text.secondary" display="block">
            {t('Açıksa asistan fatura, tahsilat ve vardiyayı yalnız taslak olarak yazar; cari kart, stok ve reçete önerileri sizin onayınızı bekler. Hiçbir şeyi silemez ya da kesinleştiremez.')}
          </Typography>
        </Box>
      )}
        </>
      )}
      <TextField select label={t('Geçerlilik')} value={days} onChange={(e) => setDays(Number(e.target.value))}>
        {[7, 30, 60, 90].filter((d) => d <= r.maxDays).map((d) => (
          <MenuItem key={d} value={d}>
            {t('{n} gün', { n: d })}
          </MenuItem>
        ))}
      </TextField>
      <ErrorAlert error={approve.error} />
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button
          onClick={() => {
            sessionStorage.removeItem(OAUTH_PENDING_KEY);
            leave(r.denyUrl);
          }}
        >
          {t('Reddet')}
        </Button>
        <Button
          variant="contained"
          disabled={!allowed || !r.connectionsEnabled || approve.isPending || (choose && (!hasCategory(pick, r.readTools) || !label.trim()))}
          onClick={() =>
            approve.mutate(
              choose ? { ...params, name: label.trim(), ...categoryBody(pick, r.readTools), writeTools: tools, days } : { ...params, ...(cats.length ? { categories: cats } : {}), write, days },
              {
                onSuccess: (out) => {
                  sessionStorage.removeItem(OAUTH_PENDING_KEY);
                  leave(out.redirectTo);
                },
              },
            )
          }
        >
          {t('Onayla ve bağlan')}
        </Button>
      </Stack>
    </Stack>
  );
}

export function OAuthConsentPage() {
  const { token, loading, accounts, accountId, selectAccount } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const params = readConsentParams(location.search);

  if (!params) {
    return (
      <Shell>
        <Alert severity="error">{t('Bağlantı isteği eksik ya da bozuk. Asistanınızdan bağlanmayı yeniden başlatın.')}</Alert>
      </Shell>
    );
  }
  if (!token) {
    return (
      <Shell>
        <Stack spacing={2}>
          <Typography variant="h5" component="h1">
            {t('Asistan bağlantısı')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Bir asistan hesabınıza bağlanmak istiyor. Önce giriş yapın; sonra bu isteğe Yapay zekâ ekranından dönebilirsiniz.')}
          </Typography>
          <Button
            variant="contained"
            onClick={() => {
              sessionStorage.setItem(OAUTH_PENDING_KEY, location.search);
              navigate('/giris', { state: { from: location.pathname } });
            }}
          >
            {t('Giriş yap')}
          </Button>
        </Stack>
      </Shell>
    );
  }
  if (loading) return <Loading />;
  if (!accountId) {
    return (
      <Shell>
        <Stack spacing={2}>
          <Typography variant="h5" component="h1">
            {t('Hangi işletme hesabı bağlansın?')}
          </Typography>
          {accounts.length === 0 && <Alert severity="info">{t('Bağlanabilecek bir işletme hesabınız yok.')}</Alert>}
          {accounts.map((a) => (
            <Button key={a.id} variant="outlined" onClick={() => selectAccount(a.id)}>
              {a.name}
            </Button>
          ))}
        </Stack>
      </Shell>
    );
  }
  return (
    <Shell>
      {accounts.length > 1 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          {t('Hesap: {hesap}', { hesap: accounts.find((a) => a.id === accountId)?.name ?? '' })}{' '}
          <Button size="small" onClick={() => selectAccount(null)}>
            {t('Değiştir')}
          </Button>
        </Typography>
      )}
      <ConsentForm params={params} />
    </Shell>
  );
}
