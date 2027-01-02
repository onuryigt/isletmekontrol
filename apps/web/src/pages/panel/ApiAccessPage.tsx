/**
 * API sayfası (52. aşama): veri API'si anahtarları, kullanım ve dış
 * bağlantıların yazdığı kayıtlar. Yalnızca hesap sahibi (API_MANAGE).
 *
 * Anahtar oluşturulunca bir kez gösterilir; sunucu yalnızca özetini saklar.
 * Kasa anahtarları (satış gönderme) burada salt okunur listelenir; onları
 * Satış kaynakları sayfası yönetir.
 */
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { ApiKeyList, ApiKeyScope, ApiRequestPage, ApiUsage, ApiWritePage, CreatedApiKey, DataApiKey } from '../../api/types';
import { ApiError } from '../../api/client';
import { BarChart } from '../../components/charts/BarChart';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { FilterRow, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { API_BASE } from '../../config';
import { dayEdge, durationText, EVENT_KIND_LABEL, KEY_STATUS, query, SCOPE_LABEL, shortDay } from '../../lib/apiAccess';
import { fmtDateTime, fmtNumber } from '../../lib/format';
import { ago } from '../../lib/posHub';
import { useAccountMutation, useBranches, useOnce } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { GroupsField, groupsText, type Monitor, monitorBody, MonitorField, RotateKeyDialog, sentGroups } from './api-access/KeyGroups';
import { SecretDialog } from './api-access/SecretDialog';
import { useWebhooks, WebhooksTab } from './api-access/WebhooksTab';
import { ApiReleaseNotesTab } from './help/ReleaseNotesPage';
import { currentLocale, t as translate, tx } from '../../i18n';

type TabKey = 'anahtarlar' | 'bildirimler' | 'kullanim' | 'yazma' | 'yenilikler';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'anahtarlar', label: tx('Anahtarlar') },
  { key: 'bildirimler', label: tx('Olay bildirimleri') },
  { key: 'kullanim', label: tx('Kullanım') },
  { key: 'yazma', label: tx('Yazma kayıtları') },
  { key: 'yenilikler', label: tx('Yenilikler') },
];

const KEY_QUERIES = ['api-keys', 'api-usage', 'api-requests'];

export const API_ENDPOINTS: { method: 'GET' | 'POST'; path: string; text: string; write?: boolean }[] = [
  { method: 'GET', path: '/v1/pos/catalog?branchId=', text: tx('Şube kataloğu ve liste fiyatları') },
  { method: 'GET', path: '/v1/pos/sales?branchId=&from=&to=', text: tx('POS fişleri, satış ve iade durumları') },
  { method: 'GET', path: '/v1/pos/payments?branchId=&from=&to=', text: tx('POS fişlerindeki ödeme satırları') },
  { method: 'GET', path: '/v1/pos/products?branchId=&from=&to=', text: tx('POS fişlerindeki ürün satırları') },
  { method: 'GET', path: '/v1/me', text: tx('Anahtarın adı, yetkisi ve kapsadığı şubeler') },
  { method: 'GET', path: '/v1/branches', text: tx('İşletmeler ve şubeler') },
  { method: 'GET', path: '/v1/staff', text: tx('Personel (ad, rol, şube; iletişim bilgisi yok)') },
  { method: 'GET', path: '/v1/shifts?from=&to=', text: tx('Vardiyalar') },
  { method: 'GET', path: '/v1/attendance?from=&to=', text: tx('Giriş-çıkış kayıtları (konum yok)') },
  { method: 'GET', path: '/v1/sales/summary?from=&to=', text: tx('Şube ve gün bazında ciro özeti') },
  { method: 'GET', path: '/v1/sales/receipts?from=&to=', text: tx('Fişler') },
  { method: 'GET', path: '/v1/stock/levels', text: tx('Depo stok bakiyeleri') },
  { method: 'POST', path: '/v1/sales?branchId=&dryRun=1', text: tx('Satış yazma (kasa bağlantısı biçimi); dryRun=1 yalnızca doğrular'), write: true },
];

function useKeys(archived: boolean) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['api-keys', accountId, archived], queryFn: () => api.get<ApiKeyList>(`/api-access/keys${archived ? '?archived=1' : ''}`), enabled: !!accountId });
}

export function ApiAccessPage() {
  const [params, setParams] = useSearchParams();
  // Olay bildirimini bilmeyen eski sunucuda sekme çıkmaz.
  const hooks = useWebhooks();
  const tabs = hooks.error instanceof ApiError && hooks.error.status === 404 ? TABS.filter((t) => t.key !== 'bildirimler') : TABS;
  const tab: TabKey = tabs.find((t) => t.key === params.get('sekme'))?.key ?? 'anahtarlar';
  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  };
  return (
    <>
      <PageHeader
        title={translate('API ve dış bağlantılar')}
        subtitle={translate('Muhasebe, raporlama ya da kendi yazılımlarınızın verilerinize erişmesi için anahtarlar. Her isteğin sonucu ve dış bağlantıların yazdığı her kayıt burada.')}
      />
      <Tabs data-tour="c-api-bolumler" value={tab} onChange={(_, v: TabKey) => go({ sekme: v === 'anahtarlar' ? null : v })} sx={{ mb: 3 }} aria-label={translate('API bölümleri')}>
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={translate(t.label)} />
        ))}
      </Tabs>
      {tab === 'anahtarlar' && <KeysTab showArchived={params.get('arsiv') === '1'} onArchived={(v) => go({ arsiv: v ? '1' : null })} />}
      {tab === 'bildirimler' && <WebhooksTab />}
      {tab === 'kullanim' && <UsageTab params={params} go={go} />}
      {tab === 'yazma' && <WritesTab params={params} go={go} />}
      {tab === 'yenilikler' && <ApiReleaseNotesTab />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Anahtarlar
// ---------------------------------------------------------------------------

/** Yeni açılan ya da yenilenen anahtar; yenilemede eskisinin kapanacağı an. */
type Shown = CreatedApiKey & { oldClosesAt?: string };

function KeysTab({ showArchived, onArchived }: { showArchived: boolean; onArchived(v: boolean): void }) {
  const keys = useKeys(showArchived);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Shown | null>(null);
  const [rotating, setRotating] = useState<DataApiKey | null>(null);
  const [revoking, setRevoking] = useState<DataApiKey | null>(null);
  const [editing, setEditing] = useState<DataApiKey | null>(null);
  const [archiving, setArchiving] = useState(false);
  const revoke = useAccountMutation<string>((a, id) => a.post(`/api-access/keys/${id}/revoke`), KEY_QUERIES);
  const restore = useAccountMutation<string>((a, id) => a.post(`/api-access/keys/${id}/restore`), KEY_QUERIES);
  const archive = useAccountMutation<void, { archived: number }>((a) => a.post('/api-access/keys/archive-revoked'), KEY_QUERIES);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const base = /^https?:\/\//.test(API_BASE) ? API_BASE : `${origin}${API_BASE}`;
  const data = keys.data;
  // Aynı bilgi geniş ekranda tablo hücresi, telefonda kart alanıdır.
  const title = (k: DataApiKey) => (
    <>
      <Typography variant="body2" sx={{ fontWeight: 500 }}>
        {k.name}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div">
        {k.prefix}… · {fmtDateTime(k.createdAt)}
        {k.createdByName ? `, ${k.createdByName}` : ''}
      </Typography>
      {k.note && (
        <Typography variant="caption" color="text.secondary" component="div">
          {k.note}
        </Typography>
      )}
    </>
  );
  const powers = (k: DataApiKey) => (
    <>
      {translate(SCOPE_LABEL[k.scope])}
      {groupsText(k) && <Typography variant="caption" color="text.secondary" component="div">{groupsText(k)}</Typography>}
      <Typography variant="caption" color="text.secondary" component="div">
        {k.scope !== 'POS_READ' && (k.allBranches ? translate('Bütün şubeler') : k.branches.map((b) => b.name).join(', '))}
        {k.scope === 'POS_READ' && k.branches.map(b => (
          <Box component="span" key={b.id} sx={{ display: 'block', overflowWrap: 'anywhere', userSelect: 'all' }}>{b.name} · {b.id}</Box>
        ))}
        {k.expiresAt ? ` · ${translate('{tarih} tarihine kadar', { tarih: fmtDateTime(k.expiresAt) })}` : ''}
      </Typography>
    </>
  );
  const state = (k: DataApiKey) => (
    <>
      <StatusBadge status={k.archivedAt ? 'locked' : KEY_STATUS[k.status].status} label={k.archivedAt ? translate('Arşivde') : translate(KEY_STATUS[k.status].label)} />
      {k.monitorUntil && k.status === 'ACTIVE' && <Typography variant="caption" color="text.secondary" component="div">{translate('Yalnız izleniyor, {tarih} anında engelleme başlar', { tarih: fmtDateTime(k.monitorUntil) })}</Typography>}
      {k.rotatedToId && k.status === 'ACTIVE' && <Typography variant="caption" color="text.secondary" component="div">{translate('Yenilendi, bu anahtar kapanacak')}</Typography>}
    </>
  );
  const usage = (k: DataApiKey) => (
    <>
      {k.remainingRequests !== undefined && <Typography variant="caption" display="block">
        {k.remainingRequests === null ? translate('API kredisi · Sınırsız') : translate('API kredisi · {n} istek kaldı', { n: k.remainingRequests })}
      </Typography>}
      {k.today.requests.toLocaleString(currentLocale())}
      {k.dailyLimit ? ` / ${k.dailyLimit.toLocaleString(currentLocale())}` : ''}
      {k.today.rejected ? ` ${translate('({n} ret)', { n: k.today.rejected })}` : ''}
      {k.dailyLimit && dailyCapReached(k) && (
        <Typography variant="caption" color="error" display="block">{translate('Günlük tavan doldu; gece yarısı açılır')}</Typography>
      )}
    </>
  );
  const actions = (k: DataApiKey) => (
    <>
      {k.archivedAt ? (
        <Button size="small" onClick={() => restore.mutate(k.id)} disabled={restore.isPending}>
          {translate('Geri al|arşiv')}
        </Button>
      ) : (
        <>
          <Button size="small" onClick={() => setEditing(k)}>
            {translate('Düzenle')}
          </Button>
          {data?.acceptsRotation && k.status === 'ACTIVE' && !k.rotatedToId && (
            <Button size="small" onClick={() => setRotating(k)}>
              {translate('Yenile|anahtar')}
            </Button>
          )}
          {k.status !== 'REVOKED' && (
            <Button size="small" color="error" onClick={() => setRevoking(k)}>
              {translate('İptal et')}
            </Button>
          )}
        </>
      )}
    </>
  );

  return (
    <Stack spacing={2}>
      <ErrorAlert error={keys.error ?? restore.error} />
      {keys.isPending && <Loading />}
      {data && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Etkin anahtar')} value={data.keys.filter((k) => k.status === 'ACTIVE').length} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Bugünkü istek')} value={data.keys.reduce((a, k) => a + k.today.requests, 0).toLocaleString(currentLocale())} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('İstek sınırı')} value={data.limits.perMinute ? translate('{n} / dk', { n: data.limits.perMinute }) : translate('Sınırsız')} note={translate('API kredisi her anahtar için dakikada yenilenir.')} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Button data-tour="c-api-anahtar-olustur" variant="contained" onClick={() => setCreating(true)}>
              {translate('+ Anahtar oluştur')}
            </Button>
            <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => onArchived(e.target.checked)} />} label={translate('Arşivlenenleri göster')} />
            <Box sx={{ flex: 1 }} />
            <Button onClick={() => setArchiving(true)} disabled={data.archivable === 0}>
              {translate('İptal edilenleri arşivle')}{data.archivable ? ` (${data.archivable})` : ''}
            </Button>
          </Stack>
          {archive.data && (
            <Alert severity="success" onClose={() => archive.reset()}>
              {translate('{n} anahtar arşivlendi. "Arşivlenenleri göster" ile görüp geri alabilirsiniz.', { n: archive.data.archived })}
            </Alert>
          )}
          {data.keys.length === 0 ? (
            <EmptyState
              title={showArchived ? translate('Anahtar yok') : translate('Henüz API anahtarı yok')}
              text={translate('Bir anahtar oluşturup kendi yazılımınıza ya da muhasebe aracınıza verin. Okuma anahtarı veri değiştiremez; şubelerle sınırlayabilir, son kullanma tarihi koyabilirsiniz.')}
            />
          ) : (
            <Box data-tour="c-api-anahtarlar">
              <ResponsiveTable
                label={translate('API anahtarları')}
                rows={data.keys}
                rowKey={(k) => k.id}
                card={(k) => ({ label: k.name, title: title(k), badge: state(k), fields: [{ label: translate('Yetki ve kapsam'), value: powers(k) }, { label: translate('Son kullanım'), value: k.lastUsedAt ? ago(k.lastUsedAt) : translate('hiç') }, { label: translate('Bugün'), value: usage(k) }], actions: actions(k) })}
              >
                <TableContainer>
                  <Table size="small" aria-label={translate('API anahtarları')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Ad')}</TableCell>
                        <TableCell>{translate('Yetki ve kapsam')}</TableCell>
                        <TableCell>{translate('Durum')}</TableCell>
                        <TableCell>{translate('Son kullanım')}</TableCell>
                        <TableCell align="right">{translate('Bugün')}</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.keys.map((k) => (
                        <TableRow key={k.id} data-testid={`api-key-${k.id}`}>
                          <TableCell>{title(k)}</TableCell>
                          <TableCell>{powers(k)}</TableCell>
                          <TableCell>{state(k)}</TableCell>
                          <TableCell>{k.lastUsedAt ? ago(k.lastUsedAt) : translate('hiç')}</TableCell>
                          <TableCell align="right">{usage(k)}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{actions(k)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}

          <SectionCard title={translate('Kasa anahtarları')} subtitle={translate('Kasa yazılımının ve yerel ajanın satış göndermek için kullandığı anahtarlar. Bunlar Satış kaynakları sayfasından yönetilir.')}>
            {data.salesKeys.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Kasa anahtarı yok.')}
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label={translate('Kasa anahtarları')}>
                  <TableBody>
                    {data.salesKeys.map((k) => (
                      <TableRow key={k.id}>
                        <TableCell>
                          {k.name}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {k.prefix}… · {k.source.name}
                            {k.branch ? ` · ${k.branch.name}` : ''}
                          </Typography>
                        </TableCell>
                        <TableCell>{translate(SCOPE_LABEL.SALES_PUSH)}</TableCell>
                        <TableCell>
                          <StatusBadge status={KEY_STATUS[k.status].status} label={translate(KEY_STATUS[k.status].label)} />
                        </TableCell>
                        <TableCell>{k.lastUsedAt ? ago(k.lastUsedAt) : translate('hiç')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            <Link component={RouterLink} to="/panel/satis-kaynaklari" sx={{ display: 'inline-block', mt: 1.5 }}>
              {translate('Satış kaynaklarına git')}
            </Link>
          </SectionCard>

          <SectionCard title={translate('Nasıl kullanılır')} subtitle={translate('Her isteğe "Authorization: Bearer <anahtar>" başlığını ekleyin. Tarih aralığı en çok 93 gün, sayfa başına en çok 200 kayıt.')}>
            <Typography variant="body2" sx={{ fontFamily: 'monospace', mb: 1.5, wordBreak: 'break-all' }}>
              {base}
            </Typography>
            <Typography variant="body2" sx={{ mb: 1.5 }}>
              {translate('Hata mesajlarının dili için isteğe Accept-Language başlığını ekleyin (ör. en). Başlık yoksa dil Türkçedir. Hata kodları değişmez.')}
            </Typography>
            <Typography variant="body2" sx={{ mb: 1.5 }}>
              {translate('/v1/pos/ yolları yalnızca ikpos_ ile başlayan POS okuma anahtarıyla çalışır. Her istekte seçili şubelerden birinin kimliğini branchId olarak gönderin. Tarihler şubenin iş günüdür. Tutarlar para birimi cinsindendir. Ödeme ve ürün satırlarını saleId ile fişe bağlayın.')}
            </Typography>
            <TableContainer>
            <Table size="small" aria-label={translate('Veri API\'si uçları')}>
              <TableBody>
                {API_ENDPOINTS.map((e) => (
                  <TableRow key={e.path}>
                    <TableCell sx={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                      {e.method} {e.path}
                    </TableCell>
                    <TableCell>
                      {translate(e.text)}
                      {e.write ? ` ${translate('(okuma ve yazma anahtarı gerekir)')}` : ''}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              {translate('Ret yanıtlarında "code" alanı nedeni söyler: KEY_REVOKED, KEY_EXPIRED, MODULE_DISABLED, RATE_LIMIT, DAILY_LIMIT, SCOPE, BRANCH_SCOPE, ACCOUNT_READ_ONLY. Satış kaynakları ve yerel ajan için ayrıntılı kılavuz Kasa bağlantı merkezinin olay günlüğündedir.')}
            </Typography>
          </SectionCard>
        </>
      )}
      {rotating && (
        <RotateKeyDialog
          apiKey={rotating}
          onClose={() => setRotating(null)}
          onDone={(k, oldClosesAt) => {
            setRotating(null);
            setCreated({ ...k, oldClosesAt });
          }}
        />
      )}
      {creating && data && (
        <CreateKeyDialog
          list={data}
          onClose={() => setCreating(false)}
          onCreated={(k) => {
            setCreating(false);
            setCreated(k);
          }}
        />
      )}
      {created && <CreatedKeyDialog created={created} onClose={() => setCreated(null)} />}
      {editing && <EditKeyDialog list={data} apiKey={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!revoking}
        title={translate('Anahtar iptal edilsin mi?')}
        text={translate('"{anahtar}" anahtarıyla yapılan istekler hemen reddedilir. İptal geri alınamaz; gerekirse yeni bir anahtar oluşturursunuz. Kullanım kayıtları silinmez.', { anahtar: revoking?.name ?? '' })}
        confirmLabel={translate('İptal et')}
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}
        onClose={() => setRevoking(null)}
      />
      <ConfirmDialog
        open={archiving}
        title={translate('İptal edilenler arşivlensin mi?')}
        text={translate('İptal edilmiş ve süresi dolmuş {n} anahtar listeden kalkar. Arşivdeki anahtarlar çalışmaz; "Arşivlenenleri göster" ile görüp listeye geri alabilirsiniz.', { n: data?.archivable ?? 0 })}
        confirmLabel={translate('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archive.mutate(undefined, { onSuccess: () => setArchiving(false) })}
        onClose={() => setArchiving(false)}
      />
    </Stack>
  );
}

/** Sunucudaki üst sınırla aynı (API_DAILY_LIMIT_MAX). */
export const DAILY_LIMIT_MAX = 10_000_000;

/** Boş: tavan yok (null); geçersiz: 'invalid'; yoksa sayı. */
export function parseDailyLimit(raw: string): number | null | 'invalid' {
  const t = raw.trim().replace(/[.\s]/g, '');
  if (!t) return null;
  if (!/^\d+$/.test(t)) return 'invalid';
  const n = Number(t);
  return n >= 1 && n <= DAILY_LIMIT_MAX ? n : 'invalid';
}

/** Bugünkü kabul edilen istek tavana ulaştı mı (sunucu da reddi böyle sayar). */
export function dailyCapReached(k: Pick<DataApiKey, 'dailyLimit' | 'today'>): boolean {
  return !!k.dailyLimit && k.today.requests - k.today.rejected >= k.dailyLimit;
}

function DailyLimitField({ value, onChange }: { value: string; onChange(v: string): void }) {
  const bad = parseDailyLimit(value) === 'invalid';
  return (
    <TextField
      label={translate('Günlük istek tavanı (isteğe bağlı)')}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      inputProps={{ inputMode: 'numeric', maxLength: 12 }}
      error={bad}
      helperText={bad
        ? translate('1 ile {n} arasında bir sayı yazın.', { n: DAILY_LIMIT_MAX.toLocaleString(currentLocale()) })
        : translate('Gün içinde (İstanbul saati) bu sayıya ulaşan anahtar gece yarısına kadar 429 DAILY_LIMIT yanıtı alır. Boş bırakılırsa tavan yok.')}
    />
  );
}

function CreateKeyDialog({ list, onClose, onCreated }: { list: ApiKeyList; onClose(): void; onCreated(k: CreatedApiKey): void }) {
  const branches = useBranches();
  const open = (branches.data ?? []).filter((b) => !b.archivedAt);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [scope, setScope] = useState<ApiKeyScope>('READ');
  const [all, setAll] = useState(true);
  const allBranches = scope !== 'POS_READ' && all;
  const [picked, setPicked] = useState<string[]>([]);
  const [groups, setGroups] = useState<string[] | null>(null);
  const dataGroups = sentGroups(groups, scope);
  const [expires, setExpires] = useState('');
  const [limit, setLimit] = useState('');
  const limitValue = parseDailyLimit(limit);
  const [monitor, setMonitor] = useState<Monitor>('keep');
  const create = useAccountMutation<void, CreatedApiKey>(
    (a) =>
      a.post('/api-access/keys', {
        name: name.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
        scope,
        branchIds: allBranches ? [] : picked,
        ...(dataGroups ? { dataGroups } : {}),
        ...(expires ? { expiresAt: dayEdge(expires, 'end') } : {}),
        ...(typeof limitValue === 'number' ? { dailyLimit: limitValue } : {}),
        ...monitorBody(monitor),
      }),
    KEY_QUERIES,
  );
  const createOnce = useOnce(create);
  const ready = name.trim().length >= 2 && (allBranches || picked.length > 0) && limitValue !== 'invalid' && (!dataGroups || dataGroups.length > 0);
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Anahtar oluştur')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={create.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} helperText={translate('Anahtarı kimin, hangi araç için kullandığını anlatın. Örneğin: Muhasebe aktarımı.')} />
          <TextField label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} />
          <RadioGroup value={scope} onChange={(e) => setScope(e.target.value as ApiKeyScope)}>
            <FormControlLabel value="POS_READ" control={<Radio />} label={translate('Yalnızca POS okuma · Katalog, fişler, ödemeler ve ürün satırları')} />
            <FormControlLabel value="READ" control={<Radio />} label={translate('Okuma: şube, personel, vardiya, giriş-çıkış, satış ve stok verisini okur')} />
            <FormControlLabel value="READ_WRITE" control={<Radio />} label={translate('Okuma ve yazma: ayrıca satış yazabilir (her yazma kayda geçer)')} />
          </RadioGroup>
          <GroupsField list={list} scope={scope} value={groups} onChange={setGroups} allBranches={allBranches} />
          {scope === 'POS_READ'
            ? <Alert severity="info">{translate('Yalnızca seçilen şubelere erişir. Personel, vardiya ve stok verilerini okuyamaz. Kayıt oluşturamaz.')}</Alert>
            : <FormControlLabel control={<Checkbox checked={all} onChange={(e) => setAll(e.target.checked)} />} label={translate('Bütün şubeler (sonradan açılanlar dahil)')} />}
          {!allBranches && (
            <TextField
              select
              label={translate('Şubeler')}
              value={picked}
              onChange={(e) => setPicked(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}
              SelectProps={{ multiple: true }}
              error={picked.length === 0}
              helperText={picked.length === 0 ? translate('En az bir şube seçin.') : translate('Anahtar yalnızca bu şubelerin verisini görür.')}
            >
              {open.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            type="date"
            label={translate('Son kullanma (isteğe bağlı)')}
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            InputLabelProps={{ shrink: true }}
            helperText={translate('Bu günün sonunda anahtar kendiliğinden çalışmaz olur.')}
          />
          <DailyLimitField value={limit} onChange={setLimit} />
          <MonitorField list={list} value={monitor} onChange={setMonitor} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={!ready || create.isPending} onClick={() => createOnce(undefined, onCreated)}>
          {translate('Oluştur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function CreatedKeyDialog({ created, onClose }: { created: Shown; onClose(): void }) {
  const until = created.expiresAt ? ` · ${translate('{tarih} tarihine kadar', { tarih: fmtDateTime(created.expiresAt) })}` : '';
  return (
    <SecretDialog
      testId="api-created-key"
      title={created.oldClosesAt ? translate('Anahtar yenilendi') : translate('Anahtar oluşturuldu')}
      warning={translate('Anahtarı şimdi kopyalayın. Bu pencere kapanınca bir daha gösterilmez; kaybederseniz iptal edip yenisini oluşturursunuz.')}
      value={created.key}
      note={`${created.name} · ${translate(SCOPE_LABEL[created.scope])}${until}${created.oldClosesAt ? ` · ${translate('eski anahtar {tarih} anında kapanır', { tarih: fmtDateTime(created.oldClosesAt) })}` : ''}`}
      onClose={onClose}
    />
  );
}

function EditKeyDialog({ list, apiKey, onClose }: { list?: ApiKeyList; apiKey: DataApiKey; onClose(): void }) {
  const [name, setName] = useState(apiKey.name);
  const [note, setNote] = useState(apiKey.note ?? '');
  const [limit, setLimit] = useState(apiKey.dailyLimit ? String(apiKey.dailyLimit) : '');
  const limitValue = parseDailyLimit(limit);
  const [monitor, setMonitor] = useState<Monitor>('keep');
  const save = useAccountMutation<void>(
    (a) =>
      a.patch(`/api-access/keys/${apiKey.id}`, {
        name: name.trim(),
        note: note.trim() || null,
        ...(limitValue !== 'invalid' && limitValue !== (apiKey.dailyLimit ?? null) ? { dailyLimit: limitValue } : {}),
        ...monitorBody(monitor),
      }),
    KEY_QUERIES,
  );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Anahtarı düzenle')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} />
          <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} />
          <DailyLimitField value={limit} onChange={setLimit} />
          <MonitorField list={list} until={apiKey.monitorUntil} value={monitor} onChange={setMonitor} />
          <Typography variant="body2" color="text.secondary">
            {translate('Yetki, şubeler ve son kullanma tarihi sonradan değişmez; gerekirse yeni bir anahtar oluşturup bunu iptal edin.')}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={name.trim().length < 2 || limitValue === 'invalid' || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Kullanım
// ---------------------------------------------------------------------------

type Go = (next: Record<string, string | null>) => void;

function UsageTab({ params, go }: { params: URLSearchParams; go: Go }) {
  const { api, accountId } = useSession();
  const days = params.get('gun') === '30' ? 30 : 7;
  const keyId = params.get('anahtar') ?? '';
  const result = params.get('sonuc') ?? '';
  const keys = useKeys(true);
  const usage = useQuery({
    queryKey: ['api-usage', accountId, days, keyId],
    queryFn: () => api.get<ApiUsage>(`/api-access/usage${query({ days, keyId })}`),
    enabled: !!accountId,
  });
  const requests = useInfiniteQuery({
    queryKey: ['api-requests', accountId, keyId, result],
    queryFn: ({ pageParam }) => api.get<ApiRequestPage>(`/api-access/requests${query({ keyId, result, cursor: pageParam ?? undefined, limit: 50 })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!accountId,
  });
  const u = usage.data;
  const rows = requests.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField select size="small" label={translate('Dönem')} value={String(days)} onChange={(e) => go({ gun: e.target.value === '30' ? '30' : null })} sx={{ minWidth: 140 }}>
          <MenuItem value="7">{translate('Son 7 gün')}</MenuItem>
          <MenuItem value="30">{translate('Son 30 gün')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('Anahtar')} value={keyId} onChange={(e) => go({ anahtar: e.target.value || null })} sx={{ minWidth: 220 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {(keys.data?.keys ?? []).map((k) => (
            <MenuItem key={k.id} value={k.id}>
              {k.name}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <ErrorAlert error={usage.error ?? requests.error} />
      {usage.isPending && <Loading />}
      {u && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('İstek')} value={u.totals.requests.toLocaleString(currentLocale())} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Reddedilen')} value={u.totals.rejected.toLocaleString(currentLocale())} trend={u.totals.rejected ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Yazma')} value={u.totals.writes.toLocaleString(currentLocale())} />
            </Grid>
          </Grid>
          <SectionCard>
            <BarChart
              title={translate('Günlük istek')}
              axis={(v) => v.toLocaleString(currentLocale())}
              points={u.series.map((d) => ({
                key: d.day,
                label: shortDay(d.day),
                value: d.requests,
                title: shortDay(d.day),
                detail: translate('{istek} istek · {ret} ret', { istek: fmtNumber(d.requests), ret: fmtNumber(d.rejected) }),
              }))}
            />
          </SectionCard>
          <SectionCard title={translate('Anahtar başına kullanım')} subtitle={translate('Son {days} gün; son kullanım anahtarın bütün geçmişinden', { days: u.days })}>
            {u.byKey.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Anahtar yok.')}
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label={translate('Anahtar başına kullanım')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Anahtar')}</TableCell>
                      <TableCell>{translate('Durum')}</TableCell>
                      <TableCell align="right">{translate('İstek')}</TableCell>
                      <TableCell align="right">{translate('Ret')}</TableCell>
                      <TableCell align="right">{translate('Yazma')}</TableCell>
                      <TableCell>{translate('Son kullanım')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {u.byKey.map((k) => (
                      <TableRow key={k.keyId} hover selected={k.keyId === keyId}>
                        <TableCell>
                          <Link component="button" type="button" onClick={() => go({ anahtar: k.keyId })} underline="hover">
                            {k.name}
                          </Link>
                          <Typography variant="caption" color="text.secondary" component="div">
                            {k.prefix}…{k.archived ? ` · ${translate('arşivde')}` : ''}
                          </Typography>
                        </TableCell>
                        <TableCell>{k.status ? <StatusBadge status={KEY_STATUS[k.status].status} label={translate(KEY_STATUS[k.status].label)} /> : '—'}</TableCell>
                        <TableCell align="right">{k.requests.toLocaleString(currentLocale())}</TableCell>
                        <TableCell align="right">{k.rejected.toLocaleString(currentLocale())}</TableCell>
                        <TableCell align="right">{fmtNumber(k.writes)}</TableCell>
                        <TableCell>{k.lastUsedAt ? <span title={fmtDateTime(k.lastUsedAt)}>{ago(k.lastUsedAt)}</span> : translate('hiç')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </SectionCard>
          {!!u.watched?.length && (
            <SectionCard title={translate('İzleme bitince engellenecek istekler')} subtitle={translate('Bu istekler yalnız izlendiği için geçti. Program bu verilere ihtiyaç duyuyorsa izin verin, duymuyorsa engellemeye geçin.')}>
              <Stack spacing={0.5}>
                {u.watched.map((r) => (
                  <Typography key={r.code} variant="body2">
                    {r.label || r.code} ({r.code}): {fmtNumber(r.count)}
                  </Typography>
                ))}
              </Stack>
            </SectionCard>
          )}
          {u.reasons.length > 0 && (
            <SectionCard title={translate('Ret nedenleri')} subtitle={translate('Son 90 günün istek kaydından')}>
              <Stack spacing={0.5}>
                {u.reasons.map((r) => (
                  <Typography key={r.code} variant="body2">
                    {r.label || r.code} ({r.code}): {r.count.toLocaleString(currentLocale())}
                  </Typography>
                ))}
              </Stack>
            </SectionCard>
          )}
        </>
      )}
      <SectionCard
        title={translate('İstek kaydı')}
        subtitle={translate('Her isteğin yolu, sonucu ve süresi. İsteğin içeriği ve sorgu değerleri saklanmaz. Satırlar 90 gün, günlük toplamlar süresiz tutulur.')}
        action={
          <TextField select size="small" label={translate('Sonuç')} value={result} onChange={(e) => go({ sonuc: e.target.value || null })} sx={{ minWidth: 150 }}>
            <MenuItem value="">{translate('Tümü')}</MenuItem>
            <MenuItem value="ok">{translate('Başarılı')}</MenuItem>
            <MenuItem value="rejected">{translate('Reddedilen')}</MenuItem>
            {(keys.data?.acceptsMonitoring || result === 'watched') && <MenuItem value="watched">{translate('İzlenen')}</MenuItem>}
          </TextField>
        }
      >
        {requests.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {translate('Kayıt yok.')}
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label={translate('İstek kaydı')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Zaman')}</TableCell>
                  <TableCell>{translate('Anahtar')}</TableCell>
                  <TableCell>{translate('İstek')}</TableCell>
                  <TableCell>{translate('Sonuç')}</TableCell>
                  <TableCell align="right">{translate('Süre')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} data-testid={`api-request-${r.id}`}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.at)}</TableCell>
                    <TableCell>
                      {r.keyName}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {r.keyPrefix}…
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'monospace' }}>
                      {r.method} {r.path}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.watched ? 'behind' : r.ok ? 'ahead' : 'critical'} label={r.watched ? translate('{kod} İzlendi: {neden}', { kod: r.status, neden: r.reasonLabel || (r.reason ?? '') }) : r.ok ? String(r.status) : `${r.status} ${r.reasonLabel || r.reason || ''}`.trim()} />
                    </TableCell>
                    <TableCell align="right">{durationText(r.durationMs)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {requests.hasNextPage && (
          <Button sx={{ mt: 1 }} onClick={() => requests.fetchNextPage()} disabled={requests.isFetchingNextPage}>
            {requests.isFetchingNextPage ? translate('Yükleniyor…') : translate('Daha fazla göster')}
          </Button>
        )}
      </SectionCard>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Yazma kayıtları
// ---------------------------------------------------------------------------

function WritesTab({ params, go }: { params: URLSearchParams; go: Go }) {
  const { api, accountId } = useSession();
  const from = params.get('bas') ?? '';
  const to = params.get('bit') ?? '';
  const approvedById = params.get('onaylayan') ?? '';
  const keyId = params.get('arac') ?? '';
  const filters = { from: dayEdge(from, 'start'), to: dayEdge(to, 'end'), approvedById, keyId };
  const writes = useInfiniteQuery({
    queryKey: ['api-writes', accountId, filters],
    queryFn: ({ pageParam }) => api.get<ApiWritePage>(`/api-access/writes${query({ ...filters, cursor: pageParam ?? undefined, limit: 50 })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!accountId,
  });
  const first = writes.data?.pages[0];
  const rows = writes.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {translate('Kasa anahtarlarının ve veri API\'si anahtarlarının hesaba yazdığı her kayıt. "Onaylayan", anahtarı oluşturan kişidir. Tarih seçilmezse son 30 gün gösterilir.')}
      </Typography>
      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
        <TextField size="small" type="date" label={translate('Başlangıç')} value={from} onChange={(e) => go({ bas: e.target.value || null })} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label={translate('Bitiş')} value={to} onChange={(e) => go({ bit: e.target.value || null })} InputLabelProps={{ shrink: true }} />
        <TextField select size="small" label={translate('Onaylayan')} value={approvedById} onChange={(e) => go({ onaylayan: e.target.value || null })} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {(first?.filters.approvers ?? []).map((u) => (
            <MenuItem key={u.id} value={u.id}>
              {u.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Araç')} value={keyId} onChange={(e) => go({ arac: e.target.value || null })} sx={{ minWidth: 220 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {(first?.filters.tools ?? []).map((t) => (
            <MenuItem key={t.keyId} value={t.keyId}>
              {t.name} ({t.type === 'DATA_API' ? translate("veri API'si") : translate('kasa')})
            </MenuItem>
          ))}
        </TextField>
      </FilterRow>
      <ErrorAlert error={writes.error} />
      {writes.isPending && <Loading />}
      {first && rows.length === 0 && <EmptyState title={translate('Bu dönemde dış bağlantı yazmadı')} text={translate('Kasa yazılımı, yerel ajan ya da veri API\'si satış yazdıkça her gönderim burada bir satır olur.')} />}
      {rows.length > 0 && (
        <TableContainer>
          <Table size="small" aria-label={translate('Yazma kayıtları')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Zaman')}</TableCell>
                <TableCell>{translate('Araç')}</TableCell>
                <TableCell>{translate('Kayıt')}</TableCell>
                <TableCell>{translate('Bağlantı')}</TableCell>
                <TableCell>{translate('Onaylayan')}</TableCell>
                <TableCell>{translate('Hedef')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} data-testid={`api-write-${r.id}`}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.at)}</TableCell>
                  <TableCell>
                    {r.tool.name}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {r.tool.prefix}…
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {translate(EVENT_KIND_LABEL[r.kind])}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {[r.rows !== null ? translate('{n} kayıt', { n: r.rows }) : null, r.created ? translate('{n} yeni', { n: r.created }) : null, r.updated ? translate('{n} güncellenen', { n: r.updated }) : null].filter(Boolean).join(', ')}
                    </Typography>
                  </TableCell>
                  <TableCell>{r.tool.type === 'DATA_API' ? translate('Veri API\'si') : translate('Kasa anahtarı')}</TableCell>
                  <TableCell>{r.approvedByName ?? translate('bilinmiyor')}</TableCell>
                  <TableCell>
                    {r.branchName ?? translate('şube yok')}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {r.sourceName}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {writes.hasNextPage && (
        <Box>
          <Button onClick={() => writes.fetchNextPage()} disabled={writes.isFetchingNextPage}>
            {writes.isFetchingNextPage ? translate('Yükleniyor…') : translate('Daha fazla göster')}
          </Button>
        </Box>
      )}
    </Stack>
  );
}
