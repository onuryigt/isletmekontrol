import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { KioskDevice, KioskPairing, KioskStatus } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { addDays, fmtDateTime, timeOf, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation, useAttendance, useBranches, useBusinesses, useKiosks } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { useAccess } from '../../lib/session';
import { BranchSelect, initialRecordBranch } from './BranchFilter';
import { branchesWithoutKiosk, entryMethods, kioskHealth, silentText } from './kioskInsights';
import { Row, SimpleTable } from './SalesInsights';
import { t, tx } from '../../i18n';
import { rich, slot } from './richText';

const STATUS: Record<KioskStatus, { label: string; color: 'success' | 'warning' | 'default' | 'error' }> = {
  PAIRED: { label: tx('Eşleşti'), color: 'success' },
  PAIRING: { label: tx('Kod bekliyor'), color: 'warning' },
  NOT_PAIRED: { label: tx('Eşleşmedi'), color: 'default' },
  REVOKED: { label: tx('Kaldırıldı'), color: 'error' },
};

/** Kiosk adresi: tablet/ekranda bu sayfa açılır, kod bir kez girilir. */
export function kioskAddress(origin = typeof window !== 'undefined' ? window.location.origin : '') {
  return `${origin}/kiosk`;
}

/**
 * Kiosk cihazları: şubede duran tablet/ekran sürekli değişen bir QR gösterir,
 * personel telefonundan okutarak giriş-çıkış yapar.
 */
export function KiosksPage() {
  const { data: access } = useAccess();
  const branches = useBranches();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const kiosks = useKiosks(branchId || undefined);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<KioskDevice | null>(null);
  const [revoking, setRevoking] = useState<KioskDevice | null>(null);
  const [pairing, setPairing] = useState<{ p: KioskPairing; wasPaired: boolean } | null>(null);
  const newCode = useAccountMutation((api, id: string) => api.post<KioskPairing>(`/kiosks/${id}/pairing-code`, {}), ['kiosks']);
  const revoke = useAccountMutation((api, id: string) => api.post(`/kiosks/${id}/revoke`, {}), ['kiosks']);
  const list = kiosks.data ?? [];
  // Son 7 günün girişleri: kiosk gerçekten kullanılıyor mu.
  const range = useMemo(() => {
    const to = new Date();
    return { from: addDays(to, -7).toISOString(), to: to.toISOString(), branchId: branchId || undefined };
  }, [branchId]);
  const records = useAttendance(range);
  const now = useMemo(() => new Date(), [kiosks.dataUpdatedAt]);
  const health = list.map((k) => kioskHealth(k, now));
  const online = health.filter((h) => h.state === 'online').length;
  const offline = health.filter((h) => h.state === 'offline').length;
  const entries = records.isSuccess ? entryMethods(records.data) : null;
  const qr = entries?.reduce((s, r) => s + r.qr, 0) ?? 0;
  const total = entries?.reduce((s, r) => s + r.total, 0) ?? 0;
  const scopedBranches = (branches.data ?? []).filter((b) => !branchId || b.id === branchId);
  const uncovered = kiosks.isSuccess ? branchesWithoutKiosk(scopedBranches, list) : [];

  return (
    <>
      <Button component={RouterLink} to="/panel/giris-cikis" startIcon={<ArrowBackIcon />} sx={{ mb: 1 }}>
        {t('Giriş-çıkış')}
      </Button>
      <PageHeader
        title={t('Kiosk ve QR')}
        subtitle={t('Şubedeki tablet ya da ekran her 20 saniyede değişen bir QR gösterir. Personel telefonundan okutup giriş-çıkış yapar; QR\'ın fotoğrafı başka yerde işe yaramaz.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} disabled={(branches.data?.length ?? 0) === 0}>
            {t('Kiosk ekle')}
          </Button>
        }
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        {rich(t('Kurulum: kioskta kullanılacak cihazda {adres} adresini açın ve burada verilen kodu girin. Kod 15 dakika geçerlidir ve bir kez kullanılır.', { adres: slot('adres') }), { adres: <strong>{kioskAddress()}</strong> })}
      </Alert>
      {(branches.data?.length ?? 0) > 1 && (
        <Box sx={{ mb: 2 }}>
          <BranchSelect branches={branches.data!} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel={t('Bütün şubeler')} />
        </Box>
      )}
      <ErrorAlert error={kiosks.error ?? newCode.error} />
      {kiosks.isSuccess && (list.length > 0 || scopedBranches.length > 0) && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Kiosk')} value={list.length} note={list.length ? t('{online} tanesi şu an çalışıyor', { online }) : t('henüz cihaz yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={t('Çevrimdışı')}
              value={offline}
              trend={offline ? 'bad' : 'neutral'}
              note={offline ? t('eşleşmiş ama 15 dakikadır sinyal yok') : t('eşleşmiş cihazların hepsi çalışıyor')}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={t('QR ile giriş')}
              value={entries ? (total ? fmtPct(Math.round((qr / total) * 100), 2) : '—') : '—'}
              note={entries ? (total ? t('son 7 günde {total} girişin {qr} tanesi', { total, qr }) : t('son 7 günde giriş yok')) : t('giriş kayıtları okunamadı')}
            />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={t('Kioskı olmayan şube')}
              value={uncovered.length}
              trend={uncovered.length ? 'bad' : 'neutral'}
              note={uncovered.length ? uncovered.slice(0, 3).map((b) => b.name).join(', ') + (uncovered.length > 3 ? ' ' + t('ve {n} şube daha', { n: uncovered.length - 3 }) : '') : t('her şubede eşleşmiş cihaz var')}
            />
          </Grid>
        </Grid>
      )}
      {kiosks.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title={t('Henüz kiosk yok')} text={t('Bir şube için kiosk ekleyin; tablet ya da ekranı verilen kodla eşleştirin.')} />
      ) : (
        <Stack spacing={1.5}>
          {list.map((k, i) => (
            <Card key={k.id} component="section" aria-label={t('Kiosk {name}', { name: k.name })}>
              <CardContent>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="subtitle1" fontWeight={700}>
                        {k.name}
                      </Typography>
                      <Chip size="small" color={STATUS[k.status].color} label={t(STATUS[k.status].label)} />
                      {health[i].state === 'online' && <StatusBadge status="ontrack" label={t('Çalışıyor')} />}
                      {health[i].state === 'offline' && (
                        <StatusBadge status="critical" label={health[i].minutesSilent === null ? t('Hiç sinyal gelmedi') : t('Son sinyal {sure} önce', { sure: silentText(health[i].minutesSilent!) })} />
                      )}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {k.businessName} · {k.branchName}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {k.status === 'PAIRED' && (k.lastSeenAt ? t('Son görülme: {zaman}', { zaman: fmtDateTime(k.lastSeenAt) }) : t('Eşleşme: {zaman}', { zaman: fmtDateTime(k.pairedAt!) }))}
                      {k.status === 'PAIRING' && k.pairingExpiresAt && t('Kod {saat} saatine kadar geçerli.', { saat: timeOf(k.pairingExpiresAt) })}
                      {k.status === 'NOT_PAIRED' && t('Cihazı eşleştirmek için yeni kod alın.')}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} flexWrap="wrap">
                    <Button size="small" onClick={() => setRenaming(k)}>
                      {t('Adını değiştir')}
                    </Button>
                    <Button
                      size="small"
                      disabled={newCode.isPending}
                      onClick={() => newCode.mutate(k.id, { onSuccess: (p) => setPairing({ p, wasPaired: k.status === 'PAIRED' }) })}
                    >
                      {k.status === 'PAIRED' ? t('Cihazı değiştir') : t('Yeni kod')}
                    </Button>
                    <Button size="small" color="error" onClick={() => setRevoking(k)}>
                      {t('Kaldır')}
                    </Button>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
      {entries && entries.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <SectionCard title={t('Girişler nasıl yapılıyor')} subtitle={t('Son 7 gün, şube şube')}>
            <SimpleTable head={[t('Şube'), 'QR', t('Uygulama'), t('Yönetici girdi'), t('QR payı')]} label={t('Giriş yolları')}>
              {entries.map((r) => (
                <Row key={r.branchId} cells={[r.branchName, r.qr, r.app, r.manager, fmtPct(r.qrPct, 2)]} />
              ))}
            </SimpleTable>
          </SectionCard>
        </Box>
      )}
      {creating && (
        <CreateDialog
          defaultBranchId={initialRecordBranch(branches.data, branchId)}
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            setCreating(false);
            setPairing({ p, wasPaired: false });
          }}
        />
      )}
      {renaming && <RenameDialog kiosk={renaming} onClose={() => setRenaming(null)} />}
      {pairing && <PairingDialog pairing={pairing.p} wasPaired={pairing.wasPaired} onClose={() => setPairing(null)} />}
      <ConfirmDialog
        open={!!revoking}
        title={t('Kioskı kaldır')}
        text={revoking ? t('{name} kaldırılsın mı? Cihaz QR göstermeyi hemen bırakır; gösterdiği son QR da geçersiz olur.', { name: revoking.name }) : ''}
        confirmLabel={t('Kaldır')}
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}
      />
    </>
  );
}

function CreateDialog(props: {
  defaultBranchId: string;
  branches: Parameters<typeof BranchSelect>[0]['branches'];
  businesses: Parameters<typeof BranchSelect>[0]['businesses'];
  onClose(): void;
  onCreated(p: KioskPairing): void;
}) {
  const [branchId, setBranchId] = useState(props.defaultBranchId);
  const [name, setName] = useState(t('Giriş tableti'));
  const create = useAccountMutation((api, body: object) => api.post<KioskPairing>('/kiosks', body), ['kiosks']);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!props.branches.some(b => b.id === branchId)) return;
    create.mutate({ branchId, name: name.trim() }, { onSuccess: props.onCreated });
  }
  return (
    <Dialog open onClose={create.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{t('Kiosk ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <BranchSelect branches={props.branches} businesses={props.businesses} value={branchId} onChange={setBranchId} fullWidth required />
            <TextField label={t('Ad')} value={name} onChange={(e) => setName(e.target.value)} required inputProps={{ maxLength: 60 }} helperText={t('Örn. Kapı yanı tablet')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending || !branchId || !name.trim()}>
            {t('Ekle ve kod al')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function RenameDialog({ kiosk, onClose }: { kiosk: KioskDevice; onClose(): void }) {
  const [name, setName] = useState(kiosk.name);
  const save = useAccountMutation((api, body: object) => api.patch(`/kiosks/${kiosk.id}`, body), ['kiosks']);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name: name.trim() }, { onSuccess: onClose });
        }}
        noValidate
      >
        <DialogTitle>{t('Kiosk adı')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth label={t('Ad')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 60 }} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function PairingDialog({ pairing, wasPaired, onClose }: { pairing: KioskPairing; wasPaired: boolean; onClose(): void }) {
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Eşleştirme kodu')}</DialogTitle>
      <DialogContent>
        <Typography>
          {rich(t('{kiosk} ({sube}) için kioskta {adres} adresini açıp bu kodu girin:', { kiosk: pairing.kiosk.name, sube: pairing.kiosk.branchName, adres: slot('adres') }), { adres: <strong>{kioskAddress()}</strong> })}
        </Typography>
        <Typography
          aria-label={t('Eşleştirme kodu')}
          sx={{ fontFamily: 'monospace', fontSize: 36, fontWeight: 700, letterSpacing: 4, textAlign: 'center', my: 3 }}
        >
          {pairing.pairingCode}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('Kod {saat} saatine kadar geçerli ve bir kez kullanılır. Bu pencereyi kapatınca kod bir daha gösterilmez; gerekirse yeni kod alırsınız.', { saat: timeOf(pairing.pairingExpiresAt) })}
        </Typography>
        {wasPaired && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            {t('Bu kioska bağlı eski cihazın eşleşmesi kaldırıldı; yeni cihaz kodu girene kadar QR gösterilmez.')}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>
          {t('Tamam')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
