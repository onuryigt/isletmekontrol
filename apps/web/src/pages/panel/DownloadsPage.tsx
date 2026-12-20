/**
 * İndirme merkezi: firmanın kullanabileceği bütün istemciler (Windows kasa
 * kurulumu, Android uygulamaları) tek yerde. Modülü olmayan uygulama kilitli
 * görünür; indirme kısa ömürlü bağlantıyla başlar. Android uygulamalarında
 * QR, telefonda bu sayfayı açar (dosyanın kendisine değil).
 */
import AndroidIcon from '@mui/icons-material/Android';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DesktopWindowsIcon from '@mui/icons-material/DesktopWindowsOutlined';
import DownloadIcon from '@mui/icons-material/Download';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import QrCodeIcon from '@mui/icons-material/QrCode2';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatusBadge } from '../../components/ui';
import { useDs } from '../../design/ds';
import { ApiError } from '../../api/client';
import {
  type DownloadProduct, type DownloadRelease, fmtSize, noteSteps, PLATFORM_LABEL, useDownloadQr, useDownloads, useStartDownload,
} from '../../lib/downloads';
import { fmtDay } from '../../lib/format';

function PlatformIcon({ platform }: { platform: string }) {
  return platform === 'android' ? <AndroidIcon /> : platform === 'windows' ? <DesktopWindowsIcon /> : <InventoryIcon />;
}

function Sha({ sha }: { sha: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!sha) return null;
  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(sha);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* pano kapalı: kişi metni elle seçer */
    }
  };
  return (
    <Stack direction="row" alignItems="center" spacing={0.5} sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>SHA-256</Typography>
      <Typography variant="caption" component="code" sx={{ fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }} title={sha}>
        {sha}
      </Typography>
      <Tooltip title={copied ? 'Kopyalandı' : 'SHA-256 kopyala'}>
        <IconButton size="small" aria-label="SHA-256 kopyala" onClick={copy}>
          <ContentCopyIcon fontSize="inherit" />
        </IconButton>
      </Tooltip>
      <Box component="span" role="status" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {copied ? 'SHA-256 kopyalandı' : ''}
      </Box>
    </Stack>
  );
}

function QrDialog({ release, onClose }: { release: DownloadRelease; onClose: () => void }) {
  const q = useDownloadQr(release.id);
  return (
    <Dialog open onClose={onClose} aria-labelledby="qr-title" maxWidth="xs" fullWidth>
      <DialogTitle id="qr-title">Telefona kur: {release.name}</DialogTitle>
      <DialogContent>
        {q.isLoading && <Loading rows={1} />}
        {q.error && <ErrorAlert error={q.error} />}
        {q.data && (
          <Stack spacing={1.5} alignItems="center">
            <Box component="img" alt={`${release.name} indirme sayfasının QR kodu`} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(q.data.svg)}`} sx={{ width: 220, height: 220, maxWidth: '100%' }} />
            <Typography variant="body2" color="text.secondary" textAlign="center">
              Telefonun kamerasıyla okutun. Panel açılır; oturum açtıktan sonra bu sayfadan indirin. Kurulumda "bilinmeyen kaynaklara izin ver" sorulursa onaylayın.
            </Typography>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}

function ReleaseMeta({ r }: { r: DownloadRelease }) {
  return (
    <Typography variant="body2" color="text.secondary">
      Sürüm {r.version}
      {r.publishedAt ? ` · ${fmtDay(r.publishedAt)}` : ''}
      {` · ${fmtSize(r.sizeBytes)}`}
    </Typography>
  );
}

export function DownloadCard({ p, highlight }: { p: DownloadProduct; highlight?: boolean }) {
  const ds = useDs();
  const start = useStartDownload();
  const [qr, setQr] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const steps = noteSteps(p.notes);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [highlight]);
  const err = start.error instanceof ApiError ? start.error.message : start.error ? 'İndirme başlatılamadı.' : null;

  return (
    <Box
      component="article"
      ref={ref}
      aria-labelledby={`dl-${p.id}`}
      sx={{ border: `1px solid ${highlight ? ds.accent : ds.line}`, borderRadius: 3, p: { xs: 2, sm: 2.5 }, bgcolor: ds.surface, minWidth: 0 }}
    >
      <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
        <Box aria-hidden sx={{ color: p.locked ? ds.ink3 : ds.accent, mt: 0.25, '& svg': { fontSize: 28 } }}>
          <PlatformIcon platform={p.platform} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography id={`dl-${p.id}`} component="h2" sx={{ fontWeight: 650, fontSize: 17 }}>{p.name}</Typography>
            <StatusBadge status="ontrack" label={PLATFORM_LABEL[p.platform] ?? p.platform} />
            {p.locked && <StatusBadge status="behind" label="Kilitli" />}
          </Stack>
          <ReleaseMeta r={p} />
          <Typography variant="body2" sx={{ mt: 1 }}>{p.summary}</Typography>
        </Box>
      </Stack>

      {p.locked ? (
        <Alert severity="info" icon={<LockIcon fontSize="inherit" />} sx={{ mt: 2 }}
          action={<Button component={RouterLink} to="/panel/market" size="small">Market</Button>}>
          Bu uygulama {p.requiredLabel ?? 'ek bir modül'} modülüyle gelir.
        </Alert>
      ) : (
        <>
          {steps.length > 0 && (
            <Box component="ol" sx={{ pl: 2.5, my: 1.5, '& li': { mb: 0.5 } }} aria-label="Kurulum adımları">
              {steps.map((s, i) => <Typography component="li" variant="body2" key={i}>{s}</Typography>)}
            </Box>
          )}
          <Sha sha={p.sha256} />
          {err && <Alert severity="error" sx={{ mt: 1.5 }}>{err}</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }}>
            <Button variant="contained" startIcon={<DownloadIcon />} disabled={start.isPending} onClick={() => start.mutate(p.id)}>
              İndir
            </Button>
            {p.platform === 'android' && (
              <Button variant="outlined" startIcon={<QrCodeIcon />} onClick={() => setQr(true)}>
                Telefona kur
              </Button>
            )}
          </Stack>
          {p.older.length > 0 && (
            <Box sx={{ mt: 1.5 }}>
              <Button size="small" onClick={() => setShowOld((v) => !v)} aria-expanded={showOld} aria-controls={`old-${p.id}`}>
                {showOld ? 'Eski sürümleri gizle' : `Eski sürümler (${p.older.length})`}
              </Button>
              {showOld && (
                <Stack id={`old-${p.id}`} component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }} spacing={1}>
                  {p.older.map((o) => (
                    <Stack component="li" key={o.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between"
                      sx={{ borderTop: `1px solid ${ds.line}`, pt: 1, minWidth: 0 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <ReleaseMeta r={o} />
                        <Sha sha={o.sha256} />
                      </Box>
                      <Button size="small" variant="text" startIcon={<DownloadIcon />} onClick={() => start.mutate(o.id)} aria-label={`Sürüm ${o.version} indir`}>
                        İndir
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
          )}
        </>
      )}
      {qr && <QrDialog release={p} onClose={() => setQr(false)} />}
    </Box>
  );
}

export function DownloadsPage() {
  const q = useDownloads();
  const [params] = useSearchParams();
  const focus = params.get('urun');
  return (
    <Box>
      <PageHeader title="İndirme merkezi" subtitle="Kasa, telefon ve personel uygulamalarınızın güncel sürümleri. İndirdiğiniz dosyanın SHA-256 özetini karttakiyle karşılaştırabilirsiniz." />
      {q.isLoading && <Loading />}
      {q.error && <ErrorAlert error={q.error} />}
      {q.data && q.data.items.length === 0 && (
        <EmptyState icon={<InventoryIcon />} title="Henüz yayınlanmış uygulama yok" text="Yeni bir uygulama yayımlandığında burada görünür." />
      )}
      {q.data && q.data.items.length > 0 && (
        <SectionCard title="Uygulamalar" padding={0}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
            {q.data.items.map((p) => <DownloadCard key={p.id} p={p} highlight={focus === p.productKey} />)}
          </Box>
        </SectionCard>
      )}
    </Box>
  );
}
