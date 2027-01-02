/**
 * Yönetim: indirme merkezi sürümleri. Taslak aç → dosya yükle (sunucu
 * SHA-256'yı hesaplar) → yayımla; hatalı sürüm geri çekilir. Komut satırı
 * karşılığı: apps/api/scripts/download-release.js (bkz. docs/indirme-merkezi.md).
 */
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { APP_HEADERS, API_BASE } from '../../config';
import { type DownloadPlatform, type DownloadRelease, fmtSize, PLATFORM_LABEL } from '../../lib/downloads';
import { useSession } from '../../lib/session';
import { usePlatform } from './platformApi';

type Status = 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN';
interface AdminRelease extends DownloadRelease {
  status: Status;
  withdrawnAt: string | null;
}
interface AdminList {
  items: AdminRelease[];
  products: { key: string; platform: DownloadPlatform; name: string; requiredSku: string | null }[];
  maxBytes: number;
}

const STATUS: Record<Status, { label: string; tone: 'ontrack' | 'ahead' | 'critical' }> = {
  DRAFT: { label: 'Taslak', tone: 'ontrack' },
  PUBLISHED: { label: 'Yayında', tone: 'ahead' },
  WITHDRAWN: { label: 'Geri çekildi', tone: 'critical' },
};

const empty = { productKey: '', platform: 'windows' as DownloadPlatform, name: '', summary: '', version: '', notes: '', requiredSku: '' };

function message(e: unknown) {
  return e instanceof ApiError || e instanceof Error ? e.message : 'İşlem tamamlanamadı.';
}

function NewRelease({ list, onClose }: { list: AdminList; onClose: () => void }) {
  const p = usePlatform();
  const qc = useQueryClient();
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  const create = useMutation({
    mutationFn: () => p.post('/platform/downloads', { ...f, requiredSku: f.requiredSku || null }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['platform', 'downloads'] });
      onClose();
    },
  });
  const pick = (key: string) => {
    const known = list.products.find((x) => x.key === key);
    setF((v) => ({ ...v, productKey: key, ...(known ? { platform: known.platform, name: known.name, requiredSku: known.requiredSku ?? '' } : {}) }));
  };
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="new-release">
      <DialogTitle id="new-release">Yeni sürüm taslağı</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {create.error && <Alert severity="error">{message(create.error)}</Alert>}
          <TextField select label="Bilinen ürün" value={list.products.some((x) => x.key === f.productKey) ? f.productKey : ''} onChange={(e) => pick(e.target.value)}>
            {list.products.map((x) => <MenuItem key={x.key} value={x.key}>{x.name} ({x.key})</MenuItem>)}
          </TextField>
          <TextField label="Ürün anahtarı" value={f.productKey} onChange={set('productKey')} helperText="Küçük harf, rakam ve tire (ör. windows-kasa)." required />
          <TextField select label="Platform" value={f.platform} onChange={set('platform')}>
            {Object.entries(PLATFORM_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          <TextField label="Görünen ad" value={f.name} onChange={set('name')} required />
          <TextField label="Kısa açıklama" value={f.summary} onChange={set('summary')} required multiline minRows={2} />
          <TextField label="Sürüm" value={f.version} onChange={set('version')} required helperText="Ör. 1.4.2" />
          <TextField label="Kurulum adımları ve gereksinimler" value={f.notes} onChange={set('notes')} multiline minRows={3} helperText="Satır başına bir adım." />
          <TextField label="Gereken modül ya da entegrasyon" value={f.requiredSku} onChange={set('requiredSku')} helperText="Boş: herkes indirir. Ör. POS, ANDROID_CALLER_ID." />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>Vazgeç</Button>
        <Button variant="contained" disabled={create.isPending} onClick={() => create.mutate()}>Taslağı kaydet</Button>
      </DialogActions>
    </Dialog>
  );
}

export function PlatformDownloadsPage() {
  const p = usePlatform();
  const { token } = useSession();
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [withdrawing, setWithdrawing] = useState<AdminRelease | null>(null);
  const [reason, setReason] = useState('');
  const list = useQuery({ queryKey: ['platform', 'downloads'], queryFn: () => p.get<AdminList>('/platform/downloads'), enabled: !!p.session });
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform', 'downloads'] });

  const upload = useMutation({
    // Dosya ham gövdeyle gider; tarayıcı akışla gönderir, sunucu belleğe almaz.
    mutationFn: async ({ id, f }: { id: string; f: File }) => {
      const res = await fetch(`${API_BASE}/platform/downloads/${id}/file?ad=${encodeURIComponent(f.name)}`, {
        method: 'PUT',
        headers: { ...APP_HEADERS, 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${token}`, 'X-Platform-Session': p.session?.token ?? '' },
        body: f,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message ?? 'Dosya yüklenemedi.');
      return body as AdminRelease;
    },
    onSettled: refresh,
  });
  const act = useMutation({
    mutationFn: ({ r, action }: { r: AdminRelease; action: 'publish' | 'withdraw' | 'delete' }) =>
      action === 'delete' ? p.delete(`/platform/downloads/${r.id}`)
        : action === 'publish' ? p.post(`/platform/downloads/${r.id}/publish`, {})
          : p.post(`/platform/downloads/${r.id}/withdraw`, { reason }),
    onSuccess: () => {
      setWithdrawing(null);
      setReason('');
      refresh();
    },
  });

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" component="h1">İndirme merkezi</Typography>
          <Typography color="text.secondary">
            Firma panelindeki uygulama sürümleri. Taslak açın, dosyayı yükleyin (en fazla {list.data ? fmtSize(list.data.maxBytes) : '200 MB'}), sonra yayımlayın.
          </Typography>
        </Box>
        <Button variant="contained" disabled={!list.data} onClick={() => setCreating(true)}>Yeni sürüm</Button>
      </Stack>
      {list.isLoading && <Loading />}
      {list.error && <ErrorAlert error={list.error} />}
      {(upload.error || act.error) && <Alert severity="error" sx={{ mb: 2 }}>{message(upload.error ?? act.error)}</Alert>}
      {upload.isPending && <Alert severity="info" sx={{ mb: 2 }}>Dosya yükleniyor…</Alert>}
      <input ref={file} type="file" hidden accept=".zip,.apk,.exe,.msi" aria-label="Sürüm dosyası" onChange={(e) => {
        const f = e.target.files?.[0];
        if (f && target) upload.mutate({ id: target, f });
        e.target.value = '';
      }} />
      {list.data && (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label="Uygulama sürümleri">
            <TableHead>
              <TableRow>
                <TableCell>Ürün</TableCell>
                <TableCell>Sürüm</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Dosya</TableCell>
                <TableCell align="right">İşlem</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.data.items.length === 0 && (
                <TableRow><TableCell colSpan={5}>Henüz sürüm yok.</TableCell></TableRow>
              )}
              {list.data.items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.productKey} · {PLATFORM_LABEL[r.platform]}{r.requiredSku ? ` · ${r.requiredSku}` : ''}</Typography>
                  </TableCell>
                  <TableCell>{r.version}{r.isCurrent ? ' (güncel)' : ''}</TableCell>
                  <TableCell><StatusBadge status={STATUS[r.status].tone} label={STATUS[r.status].label} /></TableCell>
                  <TableCell>
                    {r.sha256 ? (
                      <>
                        <Typography variant="body2">{r.fileName} · {fmtSize(r.sizeBytes)}</Typography>
                        <Typography variant="caption" component="code" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{r.sha256}</Typography>
                      </>
                    ) : '—'}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                      {r.status === 'DRAFT' && (
                        <>
                          <Button size="small" disabled={upload.isPending} onClick={() => { setTarget(r.id); file.current?.click(); }}>Dosya yükle</Button>
                          <Button size="small" variant="contained" disabled={!r.sha256 || act.isPending} onClick={() => act.mutate({ r, action: 'publish' })}>Yayımla</Button>
                          <Button size="small" color="error" disabled={act.isPending} onClick={() => act.mutate({ r, action: 'delete' })}>Sil</Button>
                        </>
                      )}
                      {r.status === 'PUBLISHED' && (
                        <Button size="small" color="error" onClick={() => setWithdrawing(r)}>Geri çek</Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      {creating && list.data && <NewRelease list={list.data} onClose={() => setCreating(false)} />}
      <Dialog open={!!withdrawing} onClose={act.isPending ? undefined : () => setWithdrawing(null)} aria-labelledby="withdraw-title" fullWidth maxWidth="xs">
        <DialogTitle id="withdraw-title">Sürümü geri çek</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {withdrawing?.name} {withdrawing?.version} firmalara artık görünmez ve indirilemez. Varsa önceki yayındaki sürüm güncel olur.
          </Typography>
          <TextField label="Gerekçe" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth required />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setWithdrawing(null)} disabled={act.isPending}>Vazgeç</Button>
          <Button color="error" variant="contained" disabled={reason.trim().length < 5 || act.isPending} onClick={() => withdrawing && act.mutate({ r: withdrawing, action: 'withdraw' })}>
            Geri çek
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
