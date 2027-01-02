/**
 * Şubenin Wi-Fi ağları (yalnız `POS_WIFI`; satış ekranının diğer ayarlarını açmaz).
 * Aynı liste fişte, müşteri ekranında ve açıksa QR menüde görünür. Kayıt, okunan
 * listenin sürümüyle gider: başkası araya girdiyse üstüne yazılmaz.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../../components/common';
import { SectionCard } from '../../../../components/ui';
import { t } from '../../../../i18n';
import type { PosUnitBranch } from '../../../../lib/posPanel';
import { useSession } from '../../../../lib/session';
import { useSharedBranch } from '../../../../lib/sharedBranch';
import { BranchPicker } from '../common';

interface Network { ssid: string; password: string | null; label: string | null }
interface Wifi { branchId: string; branchName: string; limit: number; shown?: number; version: string; wifi: (Network & { qr: string })[] }

const byteLength = (v: string) => new TextEncoder().encode(v).length;
const plain = ({ ssid, password, label }: Network): Network => ({ ssid, password, label });

const denied = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);
/** Ret, önceden okunan verinin yerine geçer: sonraki geçici hata eski şifreyi geri getiremez. */
type Guarded<T> = { value: T } | { refused: unknown };

/** Sayfa açık kaldıkça izin yeniden sorulur; sayfadan çıkınca okunan bilgi bellekte tutulmaz. */
function useGuarded<T>(name: string, path: string, key: unknown[] = []) {
  const { api, accountId } = useSession();
  const q = useQuery<Guarded<T>>({
    queryKey: [name, accountId, ...key],
    queryFn: async () => {
      try {
        return { value: await api.get<T>(path) };
      } catch (err) {
        if (denied(err)) return { refused: err };
        throw err;
      }
    },
    enabled: !!accountId,
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
    gcTime: 0,
  });
  return {
    data: q.data && 'value' in q.data ? q.data.value : undefined,
    error: q.error ?? (q.data && 'refused' in q.data ? q.data.refused : null),
    isPending: q.isPending,
    refetch: q.refetch,
  };
}

export function PosWifiPage() {
  const { accountId } = useSession();
  const list = useGuarded<PosUnitBranch[]>('wifi-branches', '/me/branches?permission=POS_WIFI');
  const [stored, setBranchId] = useSharedBranch(list.data);
  const branches = list.data;
  const branch = branches?.find((b) => b.id === stored) ?? branches?.[0];
  return (
    <>
      <PageHeader
        title={t('Wi-Fi bilgileri')}
        subtitle={t('Bu ağlar fişte ve müşteri ekranında görünür. QR menüde görünmesi menü ayarından açılır.')}
        action={branches && <BranchPicker branches={branches} value={branch?.id} onChange={setBranchId} />}
      />
      <ErrorAlert error={list.error} onRetry={() => list.refetch()} />
      {list.isPending && <Loading />}
      {branches && !branch && <Alert severity="info">{t('Yönetebileceğiniz etkin şube bulunamadı.')}</Alert>}
      {branch && <BranchWifi key={`${accountId}-${branch.id}`} branchId={branch.id} />}
    </>
  );
}

function BranchWifi({ branchId }: { branchId: string }) {
  const { api, accountId } = useSession();
  const cache = useQueryClient();
  const q = useGuarded<Wifi>('pos-wifi', `/pos/branch-info/${branchId}/wifi`, [branchId]);
  const [editing, setEditing] = useState<Network | 'new' | null>(null);
  const [removing, setRemoving] = useState<Network | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const running = useRef(false);
  const data = q.data;

  const close = () => {
    if (running.current) return;
    setEditing(null);
    setRemoving(null);
    setError(null);
  };
  async function save(change: (now: Network[]) => Network[]) {
    if (!data || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await api.put<Wifi>(`/pos/branch-info/${branchId}/wifi`, { version: data.version, wifi: change(data.wifi.map(plain)) });
      cache.setQueryData<Guarded<Wifi>>(['pos-wifi', accountId, branchId], { value: next });
      setEditing(null);
      setRemoving(null);
    } catch (err) {
      setError(err);
      if (denied(err)) cache.setQueryData<Guarded<Wifi>>(['pos-wifi', accountId, branchId], { refused: err });
      if (err instanceof ApiError && (err.code === 'POS_WIFI_CHANGED' || denied(err))) await q.refetch();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (q.isPending) return <Loading />;
  if (!data) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const full = data.wifi.length >= data.limit;
  const add = (
    <Button variant="contained" startIcon={<AddIcon />} disabled={full} onClick={() => setEditing('new')} sx={{ minHeight: 44 }}>
      {t('Wi-Fi ağı ekle')}
    </Button>
  );
  return (
    <Stack spacing={2}>
      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {data.wifi.length ? (
        <>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
            {add}
            {full && <Typography variant="body2" color="text.secondary">{t('Bir şubeye en çok {adet} ağ eklenir.', { adet: data.limit })}</Typography>}
          </Stack>
          {!!data.shown && data.wifi.length > data.shown && (
            <Typography variant="body2" color="text.secondary">
              {t('Fişe ve müşteri ekranına listedeki ilk {adet} ağ yazılır. QR menüde Wi-Fi açıksa hepsi görünür.', { adet: data.shown })}
            </Typography>
          )}
          <Box component="ul" data-tour="pos-wifi-liste" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.5, gridTemplateColumns: { md: 'repeat(2, minmax(0, 1fr))' } }}>
            {data.wifi.map((w) => <NetworkCard key={w.ssid} network={w} onEdit={() => setEditing(plain(w))} onRemove={() => setRemoving(plain(w))} />)}
          </Box>
        </>
      ) : (
        <EmptyState title={t('Bu şubede Wi-Fi ağı yok')} text={t('Eklediğiniz ağın adı ve şifresi misafire gösterilir. Personel ağını eklemeyin.')} action={add} />
      )}
      {editing && (
        <NetworkDialog
          initial={editing === 'new' ? null : editing}
          taken={data.wifi.map((w) => w.ssid)}
          busy={busy}
          error={error}
          onClose={close}
          onSave={(network) => void save((now) => {
            const at = editing === 'new' ? -1 : now.findIndex((w) => w.ssid === editing.ssid);
            return at < 0 ? [...now, network] : now.map((w, i) => (i === at ? network : w));
          })}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title={t('Ağ silinsin mi?')}
        text={t('{ag} fişten, müşteri ekranından ve QR menüden kalkar.', { ag: removing?.ssid ?? '' })}
        confirmLabel={t('Sil')}
        danger
        busy={busy}
        error={error}
        onClose={close}
        onConfirm={() => void save((now) => now.filter((w) => w.ssid !== removing?.ssid))}
      />
    </Stack>
  );
}

function NetworkCard({ network, onEdit, onRemove }: { network: Wifi['wifi'][number]; onEdit(): void; onRemove(): void }) {
  const [shown, setShown] = useState(false);
  const [qr, setQr] = useState(false);
  const [copied, setCopied] = useState<'ok' | 'failed'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(network.password!);
      setCopied('ok');
    } catch {
      // Panoya erişilemezse kişi elle seçebilsin.
      setShown(true);
      setCopied('failed');
    }
  }
  return (
    <Box component="li" aria-label={network.ssid} sx={{ minWidth: 0 }}>
      <SectionCard>
        <Stack spacing={1.25}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography component="h2" sx={{ fontWeight: 600, fontSize: 17, overflowWrap: 'anywhere' }}>{network.ssid}</Typography>
            {network.label && <Chip size="small" label={network.label} />}
          </Stack>
          {network.password ? (
            <Typography sx={{ overflowWrap: 'anywhere', fontFamily: shown ? 'monospace' : undefined }}>
              {shown ? network.password : <span aria-label={t('Şifre gizli')}>••••••••</span>}
            </Typography>
          ) : (
            <Typography color="text.secondary">{t('Şifresiz ağ')}</Typography>
          )}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ '& .MuiButton-root': { minHeight: 44 } }}>
            {network.password && <Button onClick={() => setShown(!shown)}>{shown ? t('Şifreyi gizle') : t('Şifreyi göster')}</Button>}
            {network.password && <Button onClick={() => void copy()}>{t('Şifreyi kopyala')}</Button>}
            <Button aria-expanded={qr} onClick={() => setQr(!qr)}>{qr ? t('Karekodu gizle') : t('Karekodu göster')}</Button>
            <Button onClick={onEdit}>{t('Düzenle')}</Button>
            <Button color="error" onClick={onRemove}>{t('Sil')}</Button>
          </Stack>
          <Typography role="status" variant="body2" color="text.secondary" sx={{ '&:empty': { display: 'none' } }}>
            {copied === 'ok' ? t('Kopyalandı') : copied === 'failed' ? t('Panoya erişilemedi. Şifreyi seçip elle kopyalayın.') : ''}
          </Typography>
          {qr && (
            <Box>
              <Box component="img" src={network.qr} alt={t('{ag} ağına bağlanma karekodu', { ag: network.ssid })} sx={{ width: 200, maxWidth: '100%', display: 'block', borderRadius: 1 }} />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t('Telefon kamerasıyla okutunca ağa bağlanmayı önerir.')}</Typography>
            </Box>
          )}
        </Stack>
      </SectionCard>
    </Box>
  );
}

function NetworkDialog({ initial, taken, busy, error, onClose, onSave }: {
  initial: Network | null; taken: string[]; busy: boolean; error: unknown; onClose(): void; onSave(network: Network): void;
}) {
  const [ssid, setSsid] = useState(initial?.ssid ?? '');
  const [password, setPassword] = useState(initial?.password ?? '');
  const [label, setLabel] = useState(initial?.label ?? '');
  const name = ssid.trim();
  const duplicate = name !== initial?.ssid && taken.includes(name);
  const long = byteLength(name) > 32;
  const problem = duplicate ? t('Bu ağ zaten ekli.') : long ? t('Ağ adı çok uzun.') : '';
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <Box component="form" onSubmit={(e) => {
        e.preventDefault();
        if (name && !problem && !busy) onSave({ ssid: name, password: password || null, label: label.trim() || null });
      }}>
        <DialogTitle>{initial ? t('Ağı düzenle') : t('Wi-Fi ağı ekle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <ErrorAlert error={error} />
            <TextField autoFocus required label={t('Wi-Fi ağı')} value={ssid} onChange={(e) => setSsid(e.target.value)} error={!!problem}
              helperText={problem || t('Telefonda görünen adla aynı yazın; büyük küçük harf önemlidir.')} slotProps={{ htmlInput: { maxLength: 32, autoCapitalize: 'none', spellCheck: false } }} />
            <TextField label={t('Wi-Fi şifresi')} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off"
              helperText={password && password.length < 8 ? t('Wi-Fi şifresi genellikle en az 8 karakterdir. Doğru yazdığınızı kontrol edin.') : t('Ağ şifresizse boş bırakın.')}
              slotProps={{ htmlInput: { maxLength: 63, autoCapitalize: 'none', spellCheck: false } }} />
            <TextField label={t('Açıklama (isteğe bağlı)')} value={label} onChange={(e) => setLabel(e.target.value)} helperText={t('Örneğin Bahçe ya da Üst kat. Fişte ağ adından önce yazılır.')} slotProps={{ htmlInput: { maxLength: 40 } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || !name || !!problem}>{t('Kaydet')}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
