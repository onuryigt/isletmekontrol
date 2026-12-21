/**
 * Kasa bağlantı merkezi (34. aşama): müşterinin kasasından gelen satışların
 * durumu, dış kasa adlarının bizdeki karşılıkları ve gün sonu (Z) mutabakatı.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type {
  Branch,
  Business,
  PaymentKey,
  PosDayCloseGroup,
  PosFlaggedReceipt,
  PosMappingItem,
  PosMappingKind,
  PosMappingList,
  PosOverview,
  PosSource,
  ProductCategory,
} from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, errorText, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime } from '../../lib/format';
import {
  ago,
  fmtSignedTl,
  fmtTl,
  lastDays,
  MAPPING_KIND_LABEL,
  MAPPING_KINDS,
  minutesText,
  parseTl,
  countersText,
  sourceHealth,
  unmappedText,
  unmappedTotal,
} from '../../lib/posHub';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { AgentsTab, EventsTab } from './posAgent';
import { coveredBranches, missingZDays, missingZText, nextSyncText, reconcileSummary, reconcileText, worstText } from './posHubInsights';

type TabKey = 'kaynaklar' | 'eslemeler' | 'mutabakat' | 'ajan' | 'olaylar';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'kaynaklar', label: 'Kaynaklar' },
  { key: 'eslemeler', label: 'Eşlemeler' },
  { key: 'mutabakat', label: 'Gün sonu mutabakatı' },
  { key: 'ajan', label: 'Yerel ajan' },
  { key: 'olaylar', label: 'Olay günlüğü' },
];

const HUB_KEYS = ['pos-hub', 'pos-mappings', 'pos-day-closes', 'pos-flagged', 'sales-sources', 'sales-summary'];

function useOverview() {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos-hub', accountId], queryFn: () => api.get<PosOverview>('/pos-hub'), enabled: !!accountId });
}

export function PosHubPage() {
  const [params, setParams] = useSearchParams();
  const tab: TabKey = TABS.find((t) => t.key === params.get('sekme'))?.key ?? 'kaynaklar';
  const overview = useOverview();
  const businesses = useBusinesses();
  const branches = useBranches();
  const fromSetup = params.get('aktar') === 'gopos';
  const requestedBranch = fromSetup && branches.data?.find(b => b.id === params.get('sube') && !b.archivedAt);
  const [connecting, setConnecting] = useState(false);
  const setupBranch = requestedBranch && businesses.data?.some(b => b.id === requestedBranch.businessId) &&
      overview.data?.adapters.some(a => a.key === 'GOPOS') ? requestedBranch : undefined;
  const pullAdapters = overview.data?.adapters ?? [];

  const go = (next: Partial<Record<'sekme' | 'kaynak' | 'gun' | 'sube' | 'sonuc' | 'tur' | 'kod' | 'bas' | 'bit', string | null>>) => {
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
        title="Kasa bağlantı merkezi"
        subtitle="Kasanızı değiştirmeden satışları buraya alın. Bağlantıların durumu, kasadaki adların bizdeki karşılığı ve gün sonu raporlarıyla karşılaştırma burada."
        action={
          pullAdapters.length > 0 && (
            <Button data-tour="c-kasa-merkezi-bagla" variant="contained" onClick={() => setConnecting(true)} disabled={!businesses.data?.length}>
              Kasa bağla
            </Button>
          )
        }
      />
      <ErrorAlert error={overview.error} />
      <Tabs data-tour="c-kasa-merkezi-bolumler" value={tab} onChange={(_, v: TabKey) => go({ sekme: v === 'kaynaklar' ? null : v })} sx={{ mb: 3 }} aria-label="Kasa bağlantı merkezi bölümleri">
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      {overview.isPending && <Loading />}
      {overview.data && tab === 'kaynaklar' && (
        <SourcesTab
          overview={overview.data}
          focus={params.get('kaynak')}
          onConnect={() => setConnecting(true)}
          onMappings={(id) => go({ sekme: 'eslemeler', kaynak: id })}
          onEvents={(id) => go({ sekme: 'olaylar', kaynak: id })}
        />
      )}
      {overview.data && tab === 'ajan' && (
        <AgentsTab sources={overview.data.sources} businesses={businesses.data ?? []} branches={branches.data ?? []} focus={params.get('kaynak')} />
      )}
      {overview.data && tab === 'olaylar' && <EventsTab sources={overview.data.sources} params={params} go={go} />}
      {overview.data && tab === 'eslemeler' && <MappingsTab sources={overview.data.sources} sourceId={params.get('kaynak')} onSource={(id) => go({ kaynak: id })} />}
      {overview.data && tab === 'mutabakat' && (
        <ReconcileTab sources={overview.data.sources} branches={branches.data ?? []} day={params.get('gun')} branchId={params.get('sube')} />
      )}
      {fromSetup && !setupBranch && !branches.isPending && !businesses.isPending && !overview.isPending &&
        <Alert severity="warning">GoPOS bağlantısı veya şube yetkisi doğrulanamadı. Kasa ve şubeyi elle seçin.</Alert>}
      {(connecting || setupBranch) && overview.data && (
        <ConnectDialog adapters={overview.data.adapters} businesses={businesses.data ?? []} branches={branches.data ?? []} setupBranch={setupBranch} onClose={() => {
          setConnecting(false);
          if (fromSetup) {
            const clean = new URLSearchParams(params);
            clean.delete('aktar');
            setParams(clean, {replace:true});
          }
        }} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Kaynaklar
// ---------------------------------------------------------------------------

function SourcesTab({
  overview,
  focus,
  onConnect,
  onMappings,
  onEvents,
}: {
  overview: PosOverview;
  focus: string | null;
  onConnect(): void;
  onMappings(id: string): void;
  onEvents(id: string): void;
}) {
  const sources = overview.sources;
  const [editing, setEditing] = useState<PosSource | null>(null);
  useEffect(() => {
    if (!focus) return;
    document.getElementById(`pos-source-${focus}`)?.scrollIntoView?.({ block: 'start' });
  }, [focus]);

  if (sources.length === 0) {
    return (
      <EmptyState
        title="Henüz bağlı kasa yok"
        text="Kasanızın satışlarını üç yolla alabilirsiniz: Kardo gibi desteklenen kasalara buradan bağlanarak, kasa yazılımının satışları göndermesiyle ya da CSV/Excel dosyası yükleyerek."
        action={
          overview.adapters.length > 0 ? (
            <Button variant="contained" onClick={onConnect}>
              Kasa bağla
            </Button>
          ) : undefined
        }
      />
    );
  }
  const late = sources.filter((s) => !s.paused && (s.stale || s.down || (s.sync && !s.sync.paused && s.sync.failures > 0))).length;
  const unmapped = sources.reduce((a, s) => a + unmappedTotal(s), 0);
  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label="Bağlı kaynak" value={sources.length} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label="Dikkat isteyen" value={late} trend={late ? 'bad' : 'neutral'} note={late ? 'veri gecikiyor ya da bağlantı hatalı' : 'hepsi güncel'} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label="Eşlenmemiş kayıt" value={unmapped} trend={unmapped ? 'bad' : 'neutral'} note={unmapped ? 'raporlarda "diğer" görünür' : 'hepsi eşlendi'} />
        </Grid>
      </Grid>
      {sources.map((s) => (
        <SourceCard key={s.id} source={s} highlighted={s.id === focus} onEdit={() => setEditing(s)} onMappings={() => onMappings(s.id)} onEvents={() => onEvents(s.id)} />
      ))}
      {editing && <SourceSettingsDialog source={editing} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

function kindText(s: PosSource): string {
  if (s.kind === 'PULL') return `${s.adapterLabel ?? 'Kasa'} bağlantısı, ${s.sync?.everyMinutes ? `${minutesText(s.sync.everyMinutes)}da bir çekiliyor` : 'çekiliyor'}`;
  if (s.kind === 'API') return 'Kasa yazılımı satışları gönderiyor';
  if (s.kind === 'POS') return 'Satış ekranı (kendi kasamız)';
  return 'CSV/Excel dosyası';
}

function SourceCard({
  source: s,
  highlighted,
  onEdit,
  onMappings,
  onEvents,
}: {
  source: PosSource;
  highlighted: boolean;
  onEdit(): void;
  onMappings(): void;
  onEvents(): void;
}) {
  const health = sourceHealth(s);
  const sync = useAccountMutation<void, { status: string; created?: number; updated?: number; error?: string; done?: boolean } | null>(
    (a) => a.post(`/pos-hub/sources/${s.id}/sync`),
    HUB_KEYS,
  );
  const test = useAccountMutation<void, { message: string }>((a) => a.post(`/pos-hub/sources/${s.id}/test`), []);
  const [pausing, setPausing] = useState(false);
  const resume = useAccountMutation<void>((a) => a.post(`/pos-hub/sources/${s.id}/resume`), HUB_KEYS);
  const paused = !!s.paused || !!s.sync?.paused;
  const missing = unmappedTotal(s);
  const today = countersText(s.today);
  const syncResult = sync.data;

  return (
    <SectionCard
      title={s.name}
      subtitle={`${s.businessName}${s.branchName ? ` · ${s.branchName}` : ''} · ${kindText(s)}`}
      action={<StatusBadge status={health.status} label={health.label} />}
    >
      <Box id={`pos-source-${s.id}`} data-testid={`pos-source-${s.id}`} data-highlighted={highlighted || undefined}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 3 }} sx={{ color: 'text.secondary', fontSize: 14 }}>
          <span>Son veri: {s.lastDataAt ? `${ago(s.lastDataAt)} (${fmtDateTime(s.lastDataAt)})` : 'henüz gelmedi'}</span>
          <span>{s.salesCount.toLocaleString('tr-TR')} fiş</span>
          <span>{s.staleAfterMinutes ? `${minutesText(s.staleAfterMinutes)} veri gelmezse uyarı` : 'Gecikme uyarısı kapalı'}</span>
          {s.downAfterMinutes ? <span>{minutesText(s.downAfterMinutes)} sonra "koptu"</span> : null}
        </Stack>
        {s.kind !== 'FILE' && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }} data-testid={`pos-source-today-${s.id}`}>
            Son 24 saat: {today || 'gönderim yok'}
            {s.today?.lastErrorCode && s.today.rejected > 0 ? ` (son ret: ${s.today.lastErrorCode})` : ''}
            {s.agents && s.agents.total > 0
              ? ` · Yerel ajan: ${s.agents.ok} çalışıyor${s.agents.late ? `, ${s.agents.late} gecikti` : ''}${s.agents.down ? `, ${s.agents.down} koptu` : ''}`
              : ''}
          </Typography>
        )}
        {s.adapter === 'GOPOS' && s.sync?.config && (
          <Typography variant="body2">Geçmiş satışlar · {String(s.sync.config.startDate)} – {String(s.sync.config.endDate)} · {s.salesCount} fiş</Typography>
        )}
        {s.paused && s.adapter === 'GOPOS' && <Alert severity="info">{s.pauseReason || 'Aktarım duraklatıldı'}</Alert>}
        {s.paused && s.adapter !== 'GOPOS' && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            Kaynak {s.pausedAt ? `${ago(s.pausedAt)} ` : ''}duraklatıldı{s.pauseReason ? `: ${s.pauseReason}` : ''}. Bu sürede gelen gönderimler reddedilir ve olay günlüğüne yazılır;
            yerel ajan veriyi kuyrukta bekletir.
          </Alert>
        )}
        {s.sync && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {s.sync.lastRun
              ? `Son çekme ${ago(s.sync.lastRun.at)}: ${s.sync.lastRun.ok ? `${s.sync.lastRun.created} yeni, ${s.sync.lastRun.updated} güncellenen fiş` : 'başarısız'}${s.sync.lastRun.ok && !s.sync.lastRun.done ? ', kalanı sonraki çekmede gelecek' : ''}.`
              : 'Henüz çekme yapılmadı.'}
            {s.sync.secretHint && ` Anahtar: ${s.sync.secretHint}.`}
            {nextSyncText(s.sync, new Date()) && ` ${nextSyncText(s.sync, new Date())}.`}
          </Typography>
        )}
        {s.sync?.lastError && s.sync.failures > 0 && (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {s.sync.lastError}
            {s.sync.failures > 1 && ` (${s.sync.failures} kez üst üste)`}
          </Alert>
        )}
        {missing > 0 && (
          <Alert
            severity="warning"
            sx={{ mt: 1.5 }}
            action={
              <Button color="inherit" size="small" onClick={onMappings}>
                Eşle
              </Button>
            }
          >
            Eşlenmemiş: {unmappedText(s)}. Eşleyene kadar bunlar raporlarda "diğer" olarak görünür, garson satışları prime yazılmaz.
          </Alert>
        )}
        {missing === 0 && s.uncategorizedItems30d > 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Son 30 günde {s.uncategorizedItems30d.toLocaleString('tr-TR')} satış kaleminin kategorisi yok.
          </Typography>
        )}
        <ErrorAlert error={sync.error ?? test.error ?? resume.error} />
        {syncResult && (
          <Alert severity={syncResult.status === 'FAILED' ? 'error' : 'success'} sx={{ mt: 1.5 }} onClose={() => sync.reset()}>
            {syncResult.status === 'OK'
              ? `${syncResult.created ?? 0} yeni, ${syncResult.updated ?? 0} güncellenen fiş alındı.${syncResult.done === false ? ' Kalanı birkaç dakika içinde gelecek.' : ''}`
              : syncResult.status === 'BUSY'
                ? 'Bu bağlantı zaten çekiliyor. Birazdan tekrar bakın.'
                : syncResult.status === 'SKIPPED'
                  ? 'Bu kaynak şu an çekilemiyor.'
                  : syncResult.error ?? 'Çekme başarısız oldu.'}
          </Alert>
        )}
        {test.data && (
          <Alert severity="success" sx={{ mt: 1.5 }} onClose={() => test.reset()}>
            {test.data.message}
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
          {s.kind === 'PULL' && (
            <>
              <Button variant="outlined" onClick={() => sync.mutate()} disabled={sync.isPending}>
                {sync.isPending ? 'Çekiliyor…' : 'Şimdi çek'}
              </Button>
              <Button variant="outlined" onClick={() => test.mutate()} disabled={test.isPending}>
                Bağlantıyı dene
              </Button>
            </>
          )}
          {s.kind !== 'FILE' &&
            (paused ? (
              <Button onClick={() => resume.mutate()} disabled={resume.isPending}>
                {s.kind === 'PULL' ? 'Çekmeyi sürdür' : 'Yeniden aç'}
              </Button>
            ) : (
              <Button onClick={() => setPausing(true)}>{s.kind === 'PULL' ? 'Çekmeyi durdur' : 'Duraklat'}</Button>
            ))}
          <Button onClick={onMappings}>Eşlemeleri aç</Button>
          {s.kind !== 'FILE' && <Button onClick={onEvents}>Olay günlüğü</Button>}
          <Button onClick={onEdit}>Ayarları düzenle</Button>
        </Stack>
      </Box>
      {pausing && <PauseDialog source={s} onClose={() => setPausing(false)} />}
    </SectionCard>
  );
}

const SYNC_CHOICES = [5, 10, 15, 30, 60, 180];
const STALE_CHOICES: (number | null)[] = [null, 60, 120, 180, 360, 720, 1440, 2880];
const DOWN_CHOICES: (number | null)[] = [null, 120, 240, 480, 720, 1440, 2880, 4320];

function PauseDialog({ source, onClose }: { source: PosSource; onClose(): void }) {
  const [reason, setReason] = useState('');
  const pause = useAccountMutation<void>((a) => a.post(`/pos-hub/sources/${source.id}/pause`, { reason: reason.trim() || undefined }), HUB_KEYS);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{source.kind === 'PULL' ? 'Çekme durdurulsun mu?' : 'Kaynak duraklatılsın mı?'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={pause.error} />
        <Typography variant="body2" sx={{ mb: 2 }}>
          {source.kind === 'PULL'
            ? 'Kasadan satış çekilmez, gecikme ve "koptu" uyarıları gitmez. İstediğiniz an sürdürebilirsiniz.'
            : 'Kasa programının ve yerel ajanın gönderimleri reddedilir, olay günlüğüne yazılır. Yerel ajan veriyi kuyrukta bekletir; yeniden açınca gönderir. Gecikme uyarıları bu sürede gitmez.'}
        </Typography>
        <TextField
          label="Neden (isteğe bağlı)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          fullWidth
          inputProps={{ maxLength: 300 }}
          helperText="Kaynak kartında ve olay günlüğünde görünür."
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={() => pause.mutate(undefined, { onSuccess: onClose })} disabled={pause.isPending}>
          {source.kind === 'PULL' ? 'Durdur' : 'Duraklat'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function SourceSettingsDialog({ source, onClose }: { source: PosSource; onClose(): void }) {
  const [name, setName] = useState(source.name);
  const [stale, setStale] = useState<number | null>(source.staleAfterMinutes);
  const [down, setDown] = useState<number | null>(source.downAfterMinutes ?? null);
  const [tolerance, setTolerance] = useState(String(source.reconcileToleranceTl).replace('.', ','));
  const [every, setEvery] = useState(source.sync?.everyMinutes ?? 15);
  const [newKey, setNewKey] = useState('');
  const save = useAccountMutation<Record<string, unknown>>((a, body) => a.patch(`/pos-hub/sources/${source.id}`, body), HUB_KEYS);
  const tol = parseTl(tolerance);
  const staleChoices = STALE_CHOICES.includes(stale) ? STALE_CHOICES : [...STALE_CHOICES, stale];
  const downChoices = DOWN_CHOICES.includes(down) ? DOWN_CHOICES : [...DOWN_CHOICES, down];
  const downInvalid = down !== null && stale !== null && down <= stale;

  const submit = () => {
    const body: Record<string, unknown> = { name: name.trim(), staleAfterMinutes: stale, downAfterMinutes: down, reconcileToleranceTl: tol };
    if (source.kind === 'PULL') {
      body.syncEveryMinutes = every;
      if (newKey.trim()) body.secret = { apiKey: newKey.trim() };
    }
    save.mutate(body, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Kaynak ayarları</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Ad" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} />
          <TextField
            select
            label="Veri gelmezse uyar"
            value={stale === null ? 'off' : String(stale)}
            onChange={(e) => setStale(e.target.value === 'off' ? null : Number(e.target.value))}
            helperText="Şube açıkken bu kadar süre yeni satış gelmezse yöneticilere bildirim gider."
          >
            {staleChoices.map((m) => (
              <MenuItem key={m ?? 'off'} value={m === null ? 'off' : String(m)}>
                {m === null ? 'Uyarma' : `${minutesText(m)} sonra`}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label='"Koptu" say'
            value={down === null ? 'off' : String(down)}
            onChange={(e) => setDown(e.target.value === 'off' ? null : Number(e.target.value))}
            error={downInvalid}
            helperText={
              downInvalid
                ? '"Koptu" süresi gecikme uyarısından uzun olmalı.'
                : 'Bu kadar süre hiç veri gelmezse kaynak "koptu" sayılır ve bir kez bildirim gider. Şubenin kapalı olduğu saatler sayılmaz.'
            }
          >
            {downChoices.map((m) => (
              <MenuItem key={m ?? 'off'} value={m === null ? 'off' : String(m)}>
                {m === null ? 'Kullanma' : `${minutesText(m)} sonra`}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Kabul edilen fark (TL)"
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
            error={tol === null || tol < 0 || tol > 1000}
            helperText="Gün sonu raporu ile bizdeki toplam arasında bu kadarlık fark 'tutuyor' sayılır. Fişlerdeki ödeme ve kalem toplamları da bu farkla denetlenir."
          />
          {source.kind === 'PULL' && (
            <>
              <TextField select label="Çekme sıklığı" value={every} onChange={(e) => setEvery(Number(e.target.value))} helperText="Sıklık arttıkça kasa firmasına giden istek de artar.">
                {(SYNC_CHOICES.includes(every) ? SYNC_CHOICES : [...SYNC_CHOICES, every]).map((m) => (
                  <MenuItem key={m} value={m}>
                    {minutesText(m)}da bir
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Yeni API anahtarı"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                type="password"
                autoComplete="off"
                helperText={`Boş bırakırsanız kayıtlı anahtar kalır${source.sync?.secretHint ? ` (${source.sync.secretHint})` : ''}. Anahtar şifreli saklanır, bir daha gösterilmez.`}
              />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={!name.trim() || tol === null || tol < 0 || tol > 1000 || downInvalid || save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Kasa bağlama (çekme bağlantısı)
// ---------------------------------------------------------------------------

function ConnectDialog({ adapters, businesses, branches, onClose, setupBranch }: { setupBranch?: Branch; adapters: PosOverview['adapters']; businesses: Business[]; branches: Branch[]; onClose(): void }) {
  const [adapter, setAdapter] = useState(setupBranch ? 'GOPOS' : adapters[0]?.key ?? '');
  const [businessId, setBusinessId] = useState(setupBranch?.businessId ?? (businesses.length === 1 ? businesses[0].id : ''));
  const open = branches.filter((b) => b.businessId === businessId && !b.archivedAt);
  const [branchId, setBranchId] = useState(setupBranch?.id ?? '');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'KEY' | 'CLIENT'>('KEY');
  const [apiKey, setApiKey] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [restaurantId, setRestaurantId] = useState('');
  const [startFrom, setStartFrom] = useState('');
  const [endDate, setEndDate] = useState('');
  const [storeGoId, setStoreGoId] = useState('');
  const history = adapter === 'GOPOS';
  const [every, setEvery] = useState(15);
  const info = adapters.find((a) => a.key === adapter);

  useEffect(() => {
    if (open.length === 1) setBranchId(open[0].id);
    else if (!open.some((b) => b.id === branchId)) setBranchId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  const secret = mode === 'KEY' ? { apiKey: apiKey.trim() } : { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
  const config = history ? { storeGoId: storeGoId.trim(), startDate: startFrom, endDate } : { ...(restaurantId.trim() ? { restaurantId: restaurantId.trim() } : {}), ...(startFrom ? { startFrom } : {}) };
  const ready = (!history || (!!storeGoId.trim() && !!startFrom && endDate >= startFrom)) && !!adapter && !!businessId && !!branchId && (mode === 'KEY' ? apiKey.trim().length > 0 : clientId.trim().length > 0 && clientSecret.trim().length > 0);
  const test = useAccountMutation<void, { message: string; branches: { id: string; name: string }[] | null }>(
    (a) => a.post('/pos-hub/connections/test', { businessId, branchId, adapter, config, secret }),
    [],
  );
  const create = useAccountMutation<void>(
    (a) =>
      a.post('/pos-hub/connections', {
        businessId,
        branchId,
        adapter,
        name: name.trim() || `${info?.label ?? 'Kasa'} · ${open.find((b) => b.id === branchId)?.name ?? ''}`.trim(),
        config,
        secret,
        syncEveryMinutes: every,
      }),
    HUB_KEYS,
  );

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Kasa bağla</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {info?.note && <Alert severity="info">{info.note}</Alert>}
          <ErrorAlert error={test.error ?? create.error} />
          {test.data && (
            <Alert severity="success">
              {test.data.message}
              {test.data.branches && test.data.branches.length > 1 && ` Şubeler: ${test.data.branches.map((b) => `${b.name} (${b.id})`).join(', ')}. Bu şube için doğru Kardo şube kimliğini girin.`}
            </Alert>
          )}
          {adapters.length > 1 && (
            <TextField select label="Kasa" value={adapter} disabled={test.isPending || create.isPending} onChange={(e) => {
              test.reset(); create.reset(); setApiKey(''); setClientId(''); setClientSecret('');
              setMode('KEY'); setStartFrom(''); setAdapter(e.target.value);
            }}>
              {adapters.map((a) => (
                <MenuItem key={a.key} value={a.key}>
                  {a.label}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField select label="İşletme" value={businessId} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setBusinessId(e.target.value); }}>
            {businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label="Şube" value={branchId} disabled={!businessId || test.isPending || create.isPending} onChange={(e) => { test.reset(); setBranchId(e.target.value); }} helperText="Bu bağlantıdan gelen bütün satışlar bu şubeye yazılır.">
            {open.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField label="Ad (isteğe bağlı)" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} />
          {!history && <RadioGroup row value={mode} onChange={(e) => setMode(e.target.value as 'KEY' | 'CLIENT')}>
            <FormControlLabel value="KEY" control={<Radio />} label="Anahtarla bağlan" />
            <FormControlLabel value="CLIENT" control={<Radio />} label="İstemci kimliğiyle bağlan" />
          </RadioGroup>}
          {mode === 'KEY' ? (
            <TextField label="API anahtarı" value={apiKey} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setApiKey(e.target.value); }} type="password" autoComplete="off" helperText="Kasa panelinizdeki API bölümünden alınır. Şifreli saklanır, bir daha gösterilmez." />
          ) : (
            <>
              <TextField label="İstemci kimliği" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
              <TextField label="İstemci sırrı" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} type="password" autoComplete="off" />
            </>
          )}
          {history ? (
            <>
              <TextField label="GoPOS şube kimliği (storeGoId)" value={storeGoId} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStoreGoId(e.target.value.trim()); }}
                helperText="Anahtarın bağlı olduğu şube kontrol edilir. Eşleşmezse satışlar alınmaz." />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField fullWidth label="İlk gün" type="date" value={startFrom} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStartFrom(e.target.value); }} InputLabelProps={{ shrink: true }} />
                <TextField fullWidth label="Son gün" type="date" value={endDate} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setEndDate(e.target.value); }} InputLabelProps={{ shrink: true }} inputProps={{ min: startFrom }} />
              </Stack>
              <Alert severity="warning">Önizleme yalnız ilk iş gününü kontrol eder. Önce kapanmış tek bir gün seçin. Satış, iade, iptal ve net tutarı GoPOS gün sonuyla karşılaştırın. Gece yarısından sonra kapanan şubede kapanış saatine kadar olan fişler önceki güne girer. İki tarih de dahildir. Satışlar raporlara girer. Yeni sipariş, tahsilat veya mutfak fişi oluşmaz.</Alert>
            </>
          ) : <>
          <TextField label="Kasadaki şube kimliği (isteğe bağlı)" value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} helperText="Kasa hesabınızda birden çok şube varsa bu şubenin kimliği. Bağlantıyı denediğinizde liste görünür." />
          <TextField
            label="Şu tarihten itibaren al (isteğe bağlı)"
            type="date"
            value={startFrom}
            disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStartFrom(e.target.value); }}
            InputLabelProps={{ shrink: true }}
            helperText="Boş bırakırsanız son 24 saatten başlar. Geçmişi almak daha çok istek harcar."
          />
          <TextField select label="Çekme sıklığı" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
            {SYNC_CHOICES.map((m) => (
              <MenuItem key={m} value={m}>
                {minutesText(m)}da bir
              </MenuItem>
            ))}
          </TextField>
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="outlined" onClick={() => test.mutate()} disabled={!ready || test.isPending || create.isPending}>
          {test.isPending ? 'Deneniyor…' : 'Bağlantıyı dene'}
        </Button>
        <Button variant="contained" onClick={() => create.mutate(undefined, { onSuccess: onClose })} disabled={!ready || create.isPending || test.isPending || (history && !test.isSuccess)}>
          {history ? 'Aktarımı başlat' : 'Bağla'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Eşlemeler
// ---------------------------------------------------------------------------

const TAX_CHOICES = [0, 1, 10, 20];

function MappingsTab({ sources, sourceId, onSource }: { sources: PosSource[]; sourceId: string | null; onSource(id: string): void }) {
  const { api, accountId } = useSession();
  const selected = sources.find((s) => s.id === sourceId) ?? sources.find((s) => unmappedTotal(s) > 0) ?? sources[0];
  const [kind, setKind] = useState<PosMappingKind | ''>('');
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [q, setQ] = useState('');
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const query = new URLSearchParams({ ...(kind ? { kind } : {}), ...(onlyMissing ? { unmapped: '1' } : {}), ...(q.trim() ? { q: q.trim() } : {}) }).toString();
  const list = useQuery({
    queryKey: ['pos-mappings', accountId, selected?.id, query],
    queryFn: () => api.get<PosMappingList>(`/pos-hub/sources/${selected!.id}/mappings${query ? `?${query}` : ''}`),
    enabled: !!accountId && !!selected,
  });
  const rescan = useAccountMutation<void, { filledRows: number; remaining: boolean; newValues: number }>((a) => a.post(`/pos-hub/sources/${selected!.id}/rescan`), HUB_KEYS);

  if (!selected) return <EmptyState title="Eşlenecek kaynak yok" text="Önce bir kasa bağlayın ya da satış kaynağı ekleyin. Kasadan gelen ürün, kategori, KDV, ödeme ve garson adları burada listelenir." />;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <TextField select size="small" label="Kaynak" value={selected.id} onChange={(e) => onSource(e.target.value)} sx={{ minWidth: 240 }}>
          {sources.map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name}
              {unmappedTotal(s) > 0 ? ` (${unmappedTotal(s)} eşlenmemiş)` : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Tür" value={kind} onChange={(e) => setKind(e.target.value as PosMappingKind | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          {MAPPING_KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {MAPPING_KIND_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label="Ara" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 180 }} />
        <FormControlLabel control={<Switch checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />} label="Yalnızca eşlenmemiş" />
        <Box sx={{ flex: 1 }} />
        <Button onClick={() => setCategoriesOpen(true)}>Kategorileri düzenle</Button>
        <Tooltip title="Eski satışlardaki adları yeniden okur ve yeni eşlemeleri geçmiş satışlara da uygular.">
          <span>
            <Button variant="outlined" onClick={() => rescan.mutate()} disabled={rescan.isPending}>
              {rescan.isPending ? 'Taranıyor…' : 'Geçmişi yeniden tara'}
            </Button>
          </span>
        </Tooltip>
      </Stack>
      <ErrorAlert error={list.error ?? rescan.error} />
      {rescan.data && (
        <Alert severity="success" onClose={() => rescan.reset()}>
          {rescan.data.newValues > 0 ? `${rescan.data.newValues} yeni ad bulundu.` : 'Yeni ad bulunmadı.'}
          {rescan.data.remaining && ' Çok satış var; kalanı için bir kez daha tarayın.'}
        </Alert>
      )}
      {list.isPending && <Loading />}
      {list.data && list.data.items.length === 0 && (
        <EmptyState
          title={onlyMissing ? 'Eşlenmemiş kayıt yok' : 'Henüz kayıt yok'}
          text={onlyMissing ? 'Bu kaynaktan gelen bütün adların bizde karşılığı var.' : 'Kasadan satış geldikçe ürün, kategori, KDV, ödeme ve garson adları burada görünür.'}
        />
      )}
      {list.data && list.data.items.length > 0 && <MappingTable data={list.data} sourceId={selected.id} />}
      {categoriesOpen && <CategoriesDialog businessId={selected.businessId} onClose={() => setCategoriesOpen(false)} />}
    </Stack>
  );
}

function MappingTable({ data, sourceId }: { data: PosMappingList; sourceId: string }) {
  return (
    <TableContainer>
      <Table size="small" aria-label="Eşlemeler">
        <TableHead>
          <TableRow>
            <TableCell>Kasadaki ad</TableCell>
            <TableCell>Tür</TableCell>
            <TableCell align="right">Görülme</TableCell>
            <TableCell sx={{ minWidth: 240 }}>Bizdeki karşılığı</TableCell>
            <TableCell align="right">Yoksay</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {data.items.map((m) => (
            <MappingRow key={m.id} item={m} data={data} sourceId={sourceId} />
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function MappingRow({ item: m, data, sourceId }: { item: PosMappingItem; data: PosMappingList; sourceId: string }) {
  const save = useAccountMutation<Record<string, unknown>>((a, body) => a.patch(`/pos-hub/sources/${sourceId}/mappings/${m.id}`, body), ['pos-mappings', 'pos-hub']);
  const set = (body: Record<string, unknown>) => save.mutate(body);
  let editor: ReactNode = null;
  if (m.kind === 'CATEGORY' || m.kind === 'PRODUCT') {
    editor = (
      <TextField
        select
        size="small"
        fullWidth
        label="Kategori"
        value={m.categoryId ?? ''}
        onChange={(e) => set({ categoryId: e.target.value || null })}
        helperText={!m.categoryId && m.target.via ? `Kasadaki "${m.target.via}" kategorisinden: ${m.target.label}` : undefined}
      >
        <MenuItem value="">{m.kind === 'PRODUCT' ? 'Kasadaki kategorisine göre' : 'Seçilmedi'}</MenuItem>
        {data.categories.map((c) => (
          <MenuItem key={c.id} value={c.id}>
            {c.name}
          </MenuItem>
        ))}
      </TextField>
    );
  } else if (m.kind === 'TAX') {
    const choices = m.taxRate !== null && !TAX_CHOICES.includes(m.taxRate) ? [...TAX_CHOICES, m.taxRate] : TAX_CHOICES;
    editor = (
      <TextField select size="small" fullWidth label="KDV oranı" value={m.taxRate === null ? '' : String(m.taxRate)} onChange={(e) => set({ taxRate: e.target.value === '' ? null : Number(e.target.value) })}>
        <MenuItem value="">Seçilmedi</MenuItem>
        {choices.map((r) => (
          <MenuItem key={r} value={String(r)}>
            %{r.toLocaleString('tr-TR')}
          </MenuItem>
        ))}
      </TextField>
    );
  } else if (m.kind === 'PAYMENT') {
    editor = (
      <TextField select size="small" fullWidth label="Ödeme türü" value={m.paymentMethod ?? ''} onChange={(e) => set({ paymentMethod: e.target.value as PaymentKey })}>
        {m.paymentMethod === null && (
          <MenuItem value="" disabled>
            Seçilmedi
          </MenuItem>
        )}
        {data.paymentMethods.map((p) => (
          <MenuItem key={p.key} value={p.key}>
            {p.label}
          </MenuItem>
        ))}
      </TextField>
    );
  } else if (m.kind === 'STAFF') {
    const members = m.membershipId && !data.members.some((x) => x.id === m.membershipId) ? [...data.members, { id: m.membershipId, name: m.target.label ?? 'Ayrılmış kişi' }] : data.members;
    editor = (
      <Stack spacing={0.5}>
        <TextField
          select
          size="small"
          fullWidth
          label="Personel"
          value={m.membershipId ?? ''}
          onChange={(e) => set({ membershipId: e.target.value || null })}
          helperText={m.memberDisabled ? 'Bu kişi artık aktif değil.' : undefined}
        >
          <MenuItem value="">Seçilmedi</MenuItem>
          {members.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>
        {m.suggestion && (
          <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => set({ membershipId: m.suggestion!.id })}>
            {m.suggestion.name} olarak eşle
          </Button>
        )}
      </Stack>
    );
  }
  return (
    <TableRow data-testid={`mapping-${m.id}`}>
      <TableCell>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {m.externalLabel}
        </Typography>
        {m.auto && m.mapped && (
          <Typography variant="caption" color="text.secondary">
            Otomatik eşlendi
          </Typography>
        )}
        {save.error && (
          <Typography variant="caption" color="error" component="div">
            {errorText(save.error)}
          </Typography>
        )}
      </TableCell>
      <TableCell>{MAPPING_KIND_LABEL[m.kind]}</TableCell>
      <TableCell align="right">{m.seenCount.toLocaleString('tr-TR')}</TableCell>
      <TableCell>{m.ignored ? <Typography variant="body2" color="text.secondary">Yoksayılıyor</Typography> : editor}</TableCell>
      <TableCell align="right">
        <Switch
          size="small"
          checked={m.ignored}
          onChange={(e) => set({ ignored: e.target.checked })}
          inputProps={{ 'aria-label': `${m.externalLabel} yoksay` }}
          disabled={save.isPending}
        />
      </TableCell>
    </TableRow>
  );
}

function CategoriesDialog({ businessId, onClose }: { businessId: string; onClose(): void }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['pos-categories', accountId, businessId],
    queryFn: () => api.get<ProductCategory[]>(`/pos-hub/categories?businessId=${businessId}`),
    enabled: !!accountId,
  });
  const [name, setName] = useState('');
  const [archiving, setArchiving] = useState<ProductCategory | null>(null);
  const refresh = ['pos-categories', 'pos-mappings', 'pos-hub'];
  const create = useAccountMutation<void, { autoLinked: number }>((a) => a.post('/pos-hub/categories', { businessId, name: name.trim() }), refresh);
  const archive = useAccountMutation<string>((a, id) => a.delete(`/pos-hub/categories/${id}`), refresh);
  const rename = useAccountMutation<{ id: string; name: string }>((a, v) => a.patch(`/pos-hub/categories/${v.id}`, { name: v.name }), refresh);

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Kategoriler</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Raporlarda kullanılacak kategoriler. Kasadaki kategori ve ürünleri bunlara bağlarsınız; kasadaki adla aynı olanlar kendiliğinden bağlanır.
        </Typography>
        <ErrorAlert error={list.error ?? create.error ?? archive.error ?? rename.error} />
        {create.data && create.data.autoLinked > 0 && (
          <Alert severity="success" sx={{ mb: 2 }} onClose={() => create.reset()}>
            Kasadaki aynı adlı {create.data.autoLinked} kategori bağlandı.
          </Alert>
        )}
        <Stack
          direction="row"
          spacing={1}
          component="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate(undefined, { onSuccess: () => setName('') });
          }}
        >
          <TextField size="small" label="Yeni kategori" value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} fullWidth />
          <Button type="submit" variant="contained" disabled={!name.trim() || create.isPending}>
            Ekle
          </Button>
        </Stack>
        {list.isPending && <Loading />}
        <Stack spacing={0.5} sx={{ mt: 2 }}>
          {list.data?.map((c) => (
            <Stack key={c.id} direction="row" spacing={1} alignItems="center">
              <TextField
                size="small"
                fullWidth
                defaultValue={c.name}
                inputProps={{ 'aria-label': `${c.name} adı`, maxLength: 80 }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== c.name) rename.mutate({ id: c.id, name: v });
                }}
              />
              <IconButton aria-label={`${c.name} kategorisini kaldır`} onClick={() => setArchiving(c)}>
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          {list.data?.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              Henüz kategori yok.
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!archiving}
        title="Kategori kaldırılsın mı?"
        text={`"${archiving?.name ?? ''}" listeden kalkar ve ona bağlı kasa adlarının eşlemesi boşalır. Geçmiş satışlar silinmez.`}
        confirmLabel="Kaldır"
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
        onConfirm={() =>
          archive.mutate(archiving!.id, {
            onSuccess: () => {
              setArchiving(null);
              void qc.invalidateQueries({ queryKey: ['pos-categories'] });
            },
          })
        }
      />
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Gün sonu mutabakatı
// ---------------------------------------------------------------------------

function ReconcileTab({ sources, branches, day, branchId: initialBranch }: { sources: PosSource[]; branches: Branch[]; day: string | null; branchId: string | null }) {
  const { api, accountId } = useSession();
  const initial = day ? { from: day, to: day } : lastDays(7);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [branchId, setBranchId] = useState(initialBranch ?? '');
  const [entering, setEntering] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; text: string } | null>(null);
  const openBranches = useMemo(() => branches.filter((b) => !b.archivedAt), [branches]);
  const qs = new URLSearchParams({ from, to, ...(branchId ? { branchId } : {}) }).toString();
  const rangeOk = !!from && !!to && from <= to;
  const closes = useQuery({
    queryKey: ['pos-day-closes', accountId, qs],
    queryFn: () => api.get<{ groups: PosDayCloseGroup[] }>(`/pos-hub/day-closes?${qs}`),
    enabled: !!accountId && rangeOk,
  });
  const flagged = useQuery({
    queryKey: ['pos-flagged', accountId, qs],
    queryFn: () => api.get<{ items: PosFlaggedReceipt[]; truncated: boolean }>(`/pos-hub/flagged?${qs}`),
    enabled: !!accountId && rangeOk,
  });
  // POS-5 (D·S4): satış ekranı adisyonları tutar eşitliği olmadan kapanmaz; sayaç önlemenin kanıtı.
  const posMismatch = useQuery({
    queryKey: ['pos-report', accountId, 'mismatch-count', qs],
    queryFn: () => api.get<{ count: number; checked?: number }>(`/pos-admin/reports/mismatch-count?${qs}&limit=1`),
    enabled: !!accountId && rangeOk,
    retry: false,
  });
  const remove = useAccountMutation<string>((a, id) => a.delete(`/pos-hub/day-closes/${id}`), ['pos-day-closes']);
  const groups = closes.data?.groups ?? [];
  const mismatched = groups.filter((g) => g.status === 'MISMATCH');
  const summary = reconcileSummary(groups);
  const scope = coveredBranches(sources, openBranches).filter((b) => !branchId || b.id === branchId);
  const missingZ = closes.data && rangeOk ? missingZDays(groups, scope, from, to, lastDays(1).to) : [];

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <TextField size="small" type="date" label="Başlangıç" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="Bitiş" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} error={!rangeOk} />
        <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">Bütün şubeler</MenuItem>
          {openBranches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={() => setEntering(true)} disabled={!openBranches.length}>
          Z raporu gir
        </Button>
      </Stack>
      {!rangeOk && <Alert severity="warning">Başlangıç bitişten sonra olamaz.</Alert>}

      <SectionCard
        title="Gün sonu raporları"
        subtitle="Kasanın Z raporundaki toplam ile buraya gelen satışların toplamı. Kasa Z raporunu kendisi gönderiyorsa burada kendiliğinden görünür; göndermiyorsa elle girebilirsiniz."
        action={groups.length > 0 ? <StatusBadge status={mismatched.length ? 'critical' : 'ahead'} label={mismatched.length ? `${mismatched.length} gün tutmuyor` : 'Hepsi tutuyor'} /> : undefined}
      >
        <ErrorAlert error={closes.error ?? remove.error} />
        {closes.isPending && rangeOk && <Loading />}
        {closes.data && groups.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Bu aralıkta gün sonu raporu yok.
          </Typography>
        )}
        {groups.length > 0 && (
          <Typography variant="body2" aria-label="Mutabakat özeti" sx={{ mb: 1.5 }}>
            {reconcileText(summary)}
            {worstText(summary) && ` ${worstText(summary)}`}
          </Typography>
        )}
        {missingZ.length > 0 && (
          <Typography variant="body2" color="warning.main" aria-label="Eksik Z raporları" sx={{ mb: 1.5 }}>
            Z raporu olmayan gün: {missingZText(missingZ)}. Bu günler karşılaştırılamaz; kasa göndermiyorsa Z raporunu elle girin.
          </Typography>
        )}
        {groups.length > 0 && (
          <TableContainer>
            <Table size="small" aria-label="Gün sonu raporları">
              <TableHead>
                <TableRow>
                  <TableCell>Gün</TableCell>
                  <TableCell>Şube</TableCell>
                  <TableCell align="right">Z raporu</TableCell>
                  <TableCell align="right">Bizdeki</TableCell>
                  <TableCell align="right">Fark</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {groups.map((g) => (
                  <TableRow key={`${g.branchId}-${g.businessDate}-${g.sourceId ?? ''}`} data-testid={`z-${g.businessDate}-${g.branchId}`}>
                    <TableCell>{fmtDate(g.businessDate)}</TableCell>
                    <TableCell>
                      {g.branchName}
                      {g.sourceName && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {g.sourceName}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {fmtTl(g.zTotal)}
                      {g.zReceipts !== null && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {g.zReceipts} fiş
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {fmtTl(g.ourTotal)}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {g.ourReceipts} fiş
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: g.status === 'MISMATCH' ? 600 : undefined }}>
                      {fmtSignedTl(g.diff)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={g.status === 'OK' ? 'ahead' : 'critical'} label={g.status === 'OK' ? 'Tutuyor' : 'Tutmuyor'} />
                    </TableCell>
                    <TableCell align="right">
                      {g.closes.map((c) => (
                        <Tooltip
                          key={c.id}
                          title={`${c.zNo ? `Z ${c.zNo} · ` : ''}${fmtTl(c.total)} · ${c.origin === 'MANUAL' ? `${c.enteredByName ?? 'elle'} girdi` : 'kasadan geldi'}`}
                        >
                          <IconButton size="small" aria-label={`${fmtDate(g.businessDate)} ${g.branchName} raporunu sil${c.zNo ? ` (Z ${c.zNo})` : ''}`} onClick={() => setRemoving({ id: c.id, text: `${fmtDate(g.businessDate)} ${g.branchName}${c.zNo ? `, Z ${c.zNo}` : ''}` })}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {mismatched.length > 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Fark çoğunlukla kasaya geç düşen, iptal edilen ya da eşlenmemiş satışlardan gelir. Aşağıdaki tutarı hatalı fişlere ve o günün satış listesine bakın.
          </Typography>
        )}
      </SectionCard>

      <SectionCard
        title="Tutarı hatalı fişler"
        subtitle="Ödemelerin ya da kalemlerin toplamı fiş toplamını tutmayan fişler."
        action={
          posMismatch.data ? (
            <StatusBadge
              status={posMismatch.data.count ? 'critical' : 'ahead'}
              label={`POS fişleri: ${posMismatch.data.count} hatalı${posMismatch.data.checked !== undefined ? ` / ${posMismatch.data.checked}` : ''}`}
            />
          ) : undefined
        }
      >
        <ErrorAlert error={flagged.error} />
        {flagged.isPending && rangeOk && <Loading />}
        {flagged.data && flagged.data.items.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Bu aralıkta tutarı hatalı fiş yok.
          </Typography>
        )}
        {flagged.data && flagged.data.items.length > 0 && (
          <TableContainer>
            <Table size="small" aria-label="Tutarı hatalı fişler">
              <TableHead>
                <TableRow>
                  <TableCell>Fiş</TableCell>
                  <TableCell>Zaman</TableCell>
                  <TableCell>Şube</TableCell>
                  <TableCell align="right">Fiş toplamı</TableCell>
                  <TableCell align="right">Ödemeler</TableCell>
                  <TableCell align="right">Kalemler</TableCell>
                  <TableCell>Sorun</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {flagged.data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      {r.receiptNo}
                      {r.staffName && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {r.staffName}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{fmtDateTime(r.soldAt)}</TableCell>
                    <TableCell>{r.branchName}</TableCell>
                    <TableCell align="right">{fmtTl(r.total)}</TableCell>
                    <TableCell align="right">{r.paid === null ? '–' : fmtTl(r.paid)}</TableCell>
                    <TableCell align="right">{r.lines === null ? '–' : fmtTl(r.lines)}</TableCell>
                    <TableCell>{r.issues.map((i) => i.label).join(', ')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {flagged.data?.truncated && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            İlk 200 fiş gösteriliyor. Aralığı daraltın.
          </Typography>
        )}
      </SectionCard>

      {entering && <DayCloseDialog sources={sources} branches={openBranches} defaultBranch={branchId} defaultDay={to} onClose={() => setEntering(false)} />}
      <ConfirmDialog
        open={!!removing}
        title="Gün sonu raporu silinsin mi?"
        text={`${removing?.text ?? ''} raporu silinir. Satışlar etkilenmez.`}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          remove.reset();
          setRemoving(null);
        }}
        onConfirm={() => remove.mutate(removing!.id, { onSuccess: () => setRemoving(null) })}
      />
    </Stack>
  );
}

function DayCloseDialog({ sources, branches, defaultBranch, defaultDay, onClose }: { sources: PosSource[]; branches: Branch[]; defaultBranch: string; defaultDay: string; onClose(): void }) {
  const [branchId, setBranchId] = useState(defaultBranch || (branches.length === 1 ? branches[0].id : ''));
  const branch = branches.find((b) => b.id === branchId);
  const branchSources = sources.filter((s) => branch && s.businessId === branch.businessId && (!s.branchId || s.branchId === branch.id));
  const [sourceId, setSourceId] = useState('');
  const [businessDate, setBusinessDate] = useState(defaultDay);
  const [zNo, setZNo] = useState('');
  const [total, setTotal] = useState('');
  const [receipts, setReceipts] = useState('');
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [note, setNote] = useState('');
  const totalTl = parseTl(total);
  const cashTl = cash.trim() ? parseTl(cash) : undefined;
  const cardTl = card.trim() ? parseTl(card) : undefined;
  const receiptCount = receipts.trim() ? Number(receipts) : undefined;
  const valid =
    !!branchId && !!businessDate && totalTl !== null && cashTl !== null && cardTl !== null && (receiptCount === undefined || (Number.isInteger(receiptCount) && receiptCount >= 0));
  const save = useAccountMutation<void, { zTotal: number; ourTotal: number; diff: number; status: 'OK' | 'MISMATCH' }>(
    (a) =>
      a.post('/pos-hub/day-closes', {
        branchId,
        sourceId: sourceId || null,
        businessDate,
        total: totalTl,
        ...(zNo.trim() ? { zNo: zNo.trim() } : {}),
        ...(receiptCount !== undefined ? { receiptCount } : {}),
        ...(cashTl !== undefined ? { cashTotal: cashTl } : {}),
        ...(cardTl !== undefined ? { cardTotal: cardTl } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    ['pos-day-closes'],
  );
  const result = save.data;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Z raporu gir</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        {result ? (
          <Alert severity={result.status === 'OK' ? 'success' : 'warning'} sx={{ mt: 1 }}>
            {result.status === 'OK'
              ? `Tutuyor. Z raporu ${fmtTl(result.zTotal)}, buraya gelen satışlar ${fmtTl(result.ourTotal)}.`
              : `Tutmuyor: Z raporu ${fmtTl(result.zTotal)}, buraya gelen satışlar ${fmtTl(result.ourTotal)}, fark ${fmtSignedTl(result.diff)}.`}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Şube" value={branchId} onChange={(e) => { setBranchId(e.target.value); setSourceId(''); }}>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
            {branchSources.length > 1 && (
              <TextField select label="Kasa (isteğe bağlı)" value={sourceId} onChange={(e) => setSourceId(e.target.value)} helperText="Şubede birden çok kasa varsa raporun hangisine ait olduğu.">
                <MenuItem value="">Şubenin bütün satışları</MenuItem>
                {branchSources.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField type="date" label="Gün" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} InputLabelProps={{ shrink: true }} helperText="Gece yarısından sonra kapanan günlerde açılış günü." />
            <Stack direction="row" spacing={2}>
              <TextField label="Z no (isteğe bağlı)" value={zNo} onChange={(e) => setZNo(e.target.value)} inputProps={{ maxLength: 40 }} fullWidth />
              <TextField label="Fiş sayısı (isteğe bağlı)" value={receipts} onChange={(e) => setReceipts(e.target.value)} inputProps={{ inputMode: 'numeric' }} fullWidth />
            </Stack>
            <TextField label="Z toplamı (TL)" value={total} onChange={(e) => setTotal(e.target.value)} error={!!total && totalTl === null} inputProps={{ inputMode: 'decimal' }} />
            <Stack direction="row" spacing={2}>
              <TextField label="Nakit (isteğe bağlı)" value={cash} onChange={(e) => setCash(e.target.value)} error={cashTl === null} fullWidth inputProps={{ inputMode: 'decimal' }} />
              <TextField label="Kart (isteğe bağlı)" value={card} onChange={(e) => setCard(e.target.value)} error={cardTl === null} fullWidth inputProps={{ inputMode: 'decimal' }} />
            </Stack>
            <TextField label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }} multiline minRows={2} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={onClose}>
            Kapat
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Vazgeç</Button>
            <Button variant="contained" onClick={() => save.mutate()} disabled={!valid || save.isPending}>
              Kaydet ve karşılaştır
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
