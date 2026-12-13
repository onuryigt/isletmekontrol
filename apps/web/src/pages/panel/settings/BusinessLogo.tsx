/**
 * İşletme logosu (54. aşama): yetkili okuma ucundan (jetonla) indirilip
 * tarayıcıda gösterilir; yükleme ve kaldırma ayrı pencerede. PNG, JPEG ya da
 * WebP, en fazla 1 MB.
 */
import StoreIcon from '@mui/icons-material/Storefront';
import { Alert, Avatar, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, useEffect, useRef, useState } from 'react';

import type { Business } from '../../../api/types';
import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { useSession } from '../../../lib/session';

export const LOGO_MAX = 1024 * 1024;
export const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';

/** Seçilen dosyanın sorunu (yoksa null). */
export function logoProblem(file: { size: number; type: string }): string | null {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return 'Logo PNG, JPEG ya da WebP olmalı.';
  if (file.size > LOGO_MAX) return 'Logo en fazla 1 MB olabilir.';
  return null;
}

type WithLogo = Business & { logoMime?: string | null; logoUpdatedAt?: string | null };

function useLogoUrl(b: WithLogo) {
  const { api, accountId } = useSession();
  const q = useQuery({
    queryKey: ['business-logo', accountId, b.id, b.logoUpdatedAt],
    queryFn: async () => (await api.download(`/businesses/${b.id}/logo`, 'logo')).blob,
    enabled: !!b.logoMime,
    staleTime: Infinity,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data || typeof URL.createObjectURL !== 'function') return setUrl(null);
    const u = URL.createObjectURL(q.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [q.data]);
  return url;
}

export function BusinessLogo({ business, size = 40 }: { business: WithLogo; size?: number }) {
  const url = useLogoUrl(business);
  return (
    <Avatar variant="rounded" src={url ?? undefined} alt={business.logoMime ? `${business.name} logosu` : undefined} sx={{ width: size, height: size, bgcolor: 'action.hover', color: 'text.secondary' }}>
      <StoreIcon />
    </Avatar>
  );
}

export function LogoDialog({ business, onClose }: { business: WithLogo; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const refresh = () => Promise.all(['businesses', 'business-logo', 'settings-overview'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.upload<WithLogo>(`/businesses/${business.id}/logo`, form);
    },
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/businesses/${business.id}/logo`),
    onSuccess: async () => {
      setRemoving(false);
      await refresh();
    },
  });

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const p = logoProblem(file);
    setProblem(p);
    if (!p) upload.mutate(file);
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{business.name} logosu</DialogTitle>
      <DialogContent>
        <ErrorAlert error={upload.error} />
        {problem && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {problem}
          </Alert>
        )}
        {upload.isSuccess && !problem && (
          <Alert severity="success" sx={{ mb: 2 }}>
            Logo kaydedildi.
          </Alert>
        )}
        <Stack direction="row" spacing={2} alignItems="center">
          <BusinessLogo business={business} size={72} />
          <Typography variant="body2" color="text.secondary">
            PNG, JPEG ya da WebP; en fazla 1 MB. Raporlarda ve çıktılarda işletmenizi tanıtır.
          </Typography>
        </Stack>
        <input ref={input} type="file" accept={LOGO_ACCEPT} hidden onChange={pick} data-testid="logo-input" />
      </DialogContent>
      <DialogActions>
        {business.logoMime && (
          <Button color="error" onClick={() => setRemoving(true)} disabled={remove.isPending}>
            Logoyu kaldır
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
        <Button variant="contained" onClick={() => input.current?.click()} disabled={upload.isPending}>
          {business.logoMime ? 'Yeni logo yükle' : 'Logo yükle'}
        </Button>
      </DialogActions>
      <ConfirmDialog
        open={removing}
        title="Logo kaldırılsın mı?"
        text="İşletmenin logosu silinir. İstediğiniz zaman yeniden yükleyebilirsiniz."
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate()}
        onClose={() => setRemoving(false)}
      />
    </Dialog>
  );
}
