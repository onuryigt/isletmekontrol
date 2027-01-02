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
import { fmtDate, fmtDateTime, fmtNumber } from '../../lib/format';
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
import { t as translate, tx } from '../../i18n';

type TabKey = 'kaynaklar' | 'eslemeler' | 'mutabakat' | 'ajan' | 'olaylar';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'kaynaklar', label: tx('Kaynaklar') },
  { key: 'eslemeler', label: tx('Eşlemeler') },
  { key: 'mutabakat', label: tx('Gün sonu mutabakatı') },
  { key: 'ajan', label: tx('Yerel ajan') },
  { key: 'olaylar', label: tx('Olay günlüğü') },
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
        title={translate('Kasa bağlantı merkezi')}
        subtitle={translate('Kasanızı değiştirmeden satışları buraya alın. Bağlantıların durumu, kasadaki adların bizdeki karşılığı ve gün sonu raporlarıyla karşılaştırma burada.')}
        action={
          pullAdapters.length > 0 && (
            <Button data-tour="c-kasa-merkezi-bagla" variant="contained" onClick={() => setConnecting(true)} disabled={!businesses.data?.length}>
              {translate('Kasa bağla')}
            </Button>
          )
        }
      />
      <ErrorAlert error={overview.error} />
      <Tabs data-tour="c-kasa-merkezi-bolumler" value={tab} onChange={(_, v: TabKey) => go({ sekme: v === 'kaynaklar' ? null : v })} sx={{ mb: 3 }} aria-label={translate('Kasa bağlantı merkezi bölümleri')}>
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={translate(t.label)} />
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
        <Alert severity="warning">{translate('GoPOS bağlantısı veya şube yetkisi doğrulanamadı. Kasa ve şubeyi elle seçin.')}</Alert>}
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
        title={translate('Henüz bağlı kasa yok')}
        text={translate('Kasanızın satışlarını üç yolla alabilirsiniz: Kardo gibi desteklenen kasalara buradan bağlanarak, kasa yazılımının satışları göndermesiyle ya da CSV/Excel dosyası yükleyerek.')}
        action={
          overview.adapters.length > 0 ? (
            <Button variant="contained" onClick={onConnect}>
              {translate('Kasa bağla')}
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
          <StatTile label={translate('Bağlı kaynak')} value={sources.length} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={translate('Dikkat isteyen')} value={late} trend={late ? 'bad' : 'neutral'} note={late ? translate('veri gecikiyor ya da bağlantı hatalı') : translate('hepsi güncel')} />
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <StatTile label={translate('Eşlenmemiş kayıt')} value={unmapped} trend={unmapped ? 'bad' : 'neutral'} note={unmapped ? translate('raporlarda "diğer" görünür') : translate('hepsi eşlendi')} />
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
  if (s.kind === 'PULL') return translate('{kasa} bağlantısı, {durum}', { kasa: s.adapterLabel ?? translate('Kasa'), durum: s.sync?.everyMinutes ? translate('{sure}da bir çekiliyor', { sure: minutesText(s.sync.everyMinutes) }) : translate('çekiliyor') });
  if (s.kind === 'API') return translate('Kasa yazılımı satışları gönderiyor');
  if (s.kind === 'POS') return translate('Satış ekranı (kendi kasamız)');
  return translate('CSV/Excel dosyası');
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
      action={<StatusBadge status={health.status} label={translate(health.label)} />}
    >
      <Box id={`pos-source-${s.id}`} data-testid={`pos-source-${s.id}`} data-highlighted={highlighted || undefined}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 3 }} sx={{ color: 'text.secondary', fontSize: 14 }}>
          <span>{translate('Son veri: {zaman}', { zaman: s.lastDataAt ? `${ago(s.lastDataAt)} (${fmtDateTime(s.lastDataAt)})` : translate('henüz gelmedi') })}</span>
          <span>{translate('{n} fiş', { n: fmtNumber(s.salesCount, 3) })}</span>
          <span>{s.staleAfterMinutes ? translate('{sure} veri gelmezse uyarı', { sure: minutesText(s.staleAfterMinutes) }) : translate('Gecikme uyarısı kapalı')}</span>
          {s.downAfterMinutes ? <span>{translate('{sure} sonra "koptu"', { sure: minutesText(s.downAfterMinutes) })}</span> : null}
        </Stack>
        {s.kind !== 'FILE' && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }} data-testid={`pos-source-today-${s.id}`}>
            {translate('Son 24 saat: {ozet}', { ozet: today || translate('gönderim yok') })}
            {s.today?.lastErrorCode && s.today.rejected > 0 ? ' ' + translate('(son ret: {kod})', { kod: s.today.lastErrorCode }) : ''}
            {s.agents && s.agents.total > 0
              ? ' · ' + translate('Yerel ajan: {n} çalışıyor', { n: s.agents.ok }) + (s.agents.late ? ', ' + translate('{n} gecikti', { n: s.agents.late }) : '') + (s.agents.down ? ', ' + translate('{n} koptu', { n: s.agents.down }) : '')
              : ''}
          </Typography>
        )}
        {s.adapter === 'GOPOS' && s.sync?.config && (
          <Typography variant="body2">{translate('Geçmiş satışlar · {bas} – {bit} · {n} fiş', { bas: String(s.sync.config.startDate), bit: String(s.sync.config.endDate), n: s.salesCount })}</Typography>
        )}
        {s.paused && s.adapter === 'GOPOS' && <Alert severity="info">{s.pauseReason || translate('Aktarım duraklatıldı')}</Alert>}
        {s.paused && s.adapter !== 'GOPOS' && (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            {(s.pausedAt ? translate('Kaynak {zaman} duraklatıldı', { zaman: ago(s.pausedAt) }) : translate('Kaynak duraklatıldı')) + (s.pauseReason ? `: ${s.pauseReason}` : '') + '. ' + translate('Bu sürede gelen gönderimler reddedilir ve olay günlüğüne yazılır; yerel ajan veriyi kuyrukta bekletir.')}
          </Alert>
        )}
        {s.sync && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {s.sync.lastRun
              ? translate('Son çekme {zaman}: {sonuc}.', { zaman: ago(s.sync.lastRun.at), sonuc: (s.sync.lastRun.ok ? translate('{yeni} yeni, {guncel} güncellenen fiş', { yeni: s.sync.lastRun.created, guncel: s.sync.lastRun.updated }) : translate('başarısız')) + (s.sync.lastRun.ok && !s.sync.lastRun.done ? ', ' + translate('kalanı sonraki çekmede gelecek') : '') })
              : translate('Henüz çekme yapılmadı.')}
            {s.sync.secretHint && ' ' + translate('Anahtar: {ipucu}.', { ipucu: s.sync.secretHint })}
            {nextSyncText(s.sync, new Date()) && ` ${nextSyncText(s.sync, new Date())}.`}
          </Typography>
        )}
        {s.sync?.lastError && s.sync.failures > 0 && (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {s.sync.lastError}
            {s.sync.failures > 1 && ' ' + translate('({n} kez üst üste)', { n: s.sync.failures })}
          </Alert>
        )}
        {missing > 0 && (
          <Alert
            severity="warning"
            sx={{ mt: 1.5 }}
            action={
              <Button color="inherit" size="small" onClick={onMappings}>
                {translate('Eşle')}
              </Button>
            }
          >
            {translate('Eşlenmemiş: {liste}. Eşleyene kadar bunlar raporlarda "diğer" olarak görünür, garson satışları prime yazılmaz.', { liste: unmappedText(s) })}
          </Alert>
        )}
        {missing === 0 && s.uncategorizedItems30d > 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {translate('Son 30 günde {n} satış kaleminin kategorisi yok.', { n: fmtNumber(s.uncategorizedItems30d, 3) })}
          </Typography>
        )}
        <ErrorAlert error={sync.error ?? test.error ?? resume.error} />
        {syncResult && (
          <Alert severity={syncResult.status === 'FAILED' ? 'error' : 'success'} sx={{ mt: 1.5 }} onClose={() => sync.reset()}>
            {syncResult.status === 'OK'
              ? translate('{yeni} yeni, {guncel} güncellenen fiş alındı.', { yeni: syncResult.created ?? 0, guncel: syncResult.updated ?? 0 }) + (syncResult.done === false ? ' ' + translate('Kalanı birkaç dakika içinde gelecek.') : '')
              : syncResult.status === 'BUSY'
                ? translate('Bu bağlantı zaten çekiliyor. Birazdan tekrar bakın.')
                : syncResult.status === 'SKIPPED'
                  ? translate('Bu kaynak şu an çekilemiyor.')
                  : syncResult.error ?? translate('Çekme başarısız oldu.')}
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
                {sync.isPending ? translate('Çekiliyor…') : translate('Şimdi çek')}
              </Button>
              <Button variant="outlined" onClick={() => test.mutate()} disabled={test.isPending}>
                {translate('Bağlantıyı dene')}
              </Button>
            </>
          )}
          {s.kind !== 'FILE' &&
            (paused ? (
              <Button onClick={() => resume.mutate()} disabled={resume.isPending}>
                {s.kind === 'PULL' ? translate('Çekmeyi sürdür') : translate('Yeniden aç')}
              </Button>
            ) : (
              <Button onClick={() => setPausing(true)}>{s.kind === 'PULL' ? translate('Çekmeyi durdur') : translate('Duraklat')}</Button>
            ))}
          <Button onClick={onMappings}>{translate('Eşlemeleri aç')}</Button>
          {s.kind !== 'FILE' && <Button onClick={onEvents}>{translate('Olay günlüğü')}</Button>}
          <Button onClick={onEdit}>{translate('Ayarları düzenle')}</Button>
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
    <Dialog open onClose={pause.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{source.kind === 'PULL' ? translate('Çekme durdurulsun mu?') : translate('Kaynak duraklatılsın mı?')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={pause.error} />
        <Typography variant="body2" sx={{ mb: 2 }}>
          {source.kind === 'PULL'
            ? translate('Kasadan satış çekilmez, gecikme ve "koptu" uyarıları gitmez. İstediğiniz an sürdürebilirsiniz.')
            : translate('Kasa programının ve yerel ajanın gönderimleri reddedilir, olay günlüğüne yazılır. Yerel ajan veriyi kuyrukta bekletir; yeniden açınca gönderir. Gecikme uyarıları bu sürede gitmez.')}
        </Typography>
        <TextField
          label={translate('Neden (isteğe bağlı)')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          fullWidth
          inputProps={{ maxLength: 300 }}
          helperText={translate('Kaynak kartında ve olay günlüğünde görünür.')}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={pause.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => pause.mutate(undefined, { onSuccess: onClose })} disabled={pause.isPending}>
          {source.kind === 'PULL' ? translate('Durdur') : translate('Duraklat')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Kaynak ayarları')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} />
          <TextField
            select
            label={translate('Veri gelmezse uyar')}
            value={stale === null ? 'off' : String(stale)}
            onChange={(e) => setStale(e.target.value === 'off' ? null : Number(e.target.value))}
            helperText={translate('Şube açıkken bu kadar süre yeni satış gelmezse yöneticilere bildirim gider.')}
          >
            {staleChoices.map((m) => (
              <MenuItem key={m ?? 'off'} value={m === null ? 'off' : String(m)}>
                {m === null ? translate('Uyarma') : translate('{sure} sonra', { sure: minutesText(m) })}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label={translate('"Koptu" say')}
            value={down === null ? 'off' : String(down)}
            onChange={(e) => setDown(e.target.value === 'off' ? null : Number(e.target.value))}
            error={downInvalid}
            helperText={
              downInvalid
                ? translate('"Koptu" süresi gecikme uyarısından uzun olmalı.')
                : translate('Bu kadar süre hiç veri gelmezse kaynak "koptu" sayılır ve bir kez bildirim gider. Şubenin kapalı olduğu saatler sayılmaz.')
            }
          >
            {downChoices.map((m) => (
              <MenuItem key={m ?? 'off'} value={m === null ? 'off' : String(m)}>
                {m === null ? translate('Kullanma') : translate('{sure} sonra', { sure: minutesText(m) })}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label={translate('Kabul edilen fark (TL)')}
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
            error={tol === null || tol < 0 || tol > 1000}
            helperText={translate('Gün sonu raporu ile bizdeki toplam arasında bu kadarlık fark \'tutuyor\' sayılır. Fişlerdeki ödeme ve kalem toplamları da bu farkla denetlenir.')}
          />
          {source.kind === 'PULL' && (
            <>
              <TextField select label={translate('Çekme sıklığı')} value={every} onChange={(e) => setEvery(Number(e.target.value))} helperText={translate('Sıklık arttıkça kasa firmasına giden istek de artar.')}>
                {(SYNC_CHOICES.includes(every) ? SYNC_CHOICES : [...SYNC_CHOICES, every]).map((m) => (
                  <MenuItem key={m} value={m}>
                    {translate('{sure}da bir', { sure: minutesText(m) })}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label={translate('Yeni API anahtarı')}
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                type="password"
                autoComplete="off"
                helperText={(source.sync?.secretHint ? translate('Boş bırakırsanız kayıtlı anahtar kalır ({ipucu}). Anahtar şifreli saklanır, bir daha gösterilmez.', { ipucu: source.sync.secretHint }) : translate('Boş bırakırsanız kayıtlı anahtar kalır. Anahtar şifreli saklanır, bir daha gösterilmez.'))}
              />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={!name.trim() || tol === null || tol < 0 || tol > 1000 || downInvalid || save.isPending}>
          {translate('Kaydet')}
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
        name: name.trim() || `${info?.label ?? translate('Kasa')} · ${open.find((b) => b.id === branchId)?.name ?? ''}`.trim(),
        config,
        secret,
        syncEveryMinutes: every,
      }),
    HUB_KEYS,
  );

  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Kasa bağla')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {info?.note && <Alert severity="info">{info.note}</Alert>}
          <ErrorAlert error={test.error ?? create.error} />
          {test.data && (
            <Alert severity="success">
              {test.data.message}
              {test.data.branches && test.data.branches.length > 1 && ' ' + translate('Şubeler: {subeler}. Bu şube için doğru Kardo şube kimliğini girin.', { subeler: test.data.branches.map((b) => `${b.name} (${b.id})`).join(', ') })}
            </Alert>
          )}
          {adapters.length > 1 && (
            <TextField select label={translate('Kasa')} value={adapter} disabled={test.isPending || create.isPending} onChange={(e) => {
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
          <TextField select label={translate('İşletme')} value={businessId} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setBusinessId(e.target.value); }}>
            {businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label={translate('Şube')} value={branchId} disabled={!businessId || test.isPending || create.isPending} onChange={(e) => { test.reset(); setBranchId(e.target.value); }} helperText={translate('Bu bağlantıdan gelen bütün satışlar bu şubeye yazılır.')}>
            {open.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField label={translate('Ad (isteğe bağlı)')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} />
          {!history && <RadioGroup row value={mode} onChange={(e) => setMode(e.target.value as 'KEY' | 'CLIENT')}>
            <FormControlLabel value="KEY" control={<Radio />} label={translate('Anahtarla bağlan')} />
            <FormControlLabel value="CLIENT" control={<Radio />} label={translate('İstemci kimliğiyle bağlan')} />
          </RadioGroup>}
          {mode === 'KEY' ? (
            <TextField label={translate('API anahtarı')} value={apiKey} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setApiKey(e.target.value); }} type="password" autoComplete="off" helperText={translate('Kasa panelinizdeki API bölümünden alınır. Şifreli saklanır, bir daha gösterilmez.')} />
          ) : (
            <>
              <TextField label={translate('İstemci kimliği')} value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
              <TextField label={translate('İstemci sırrı')} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} type="password" autoComplete="off" />
            </>
          )}
          {history ? (
            <>
              <TextField label={translate('GoPOS şube kimliği (storeGoId)')} value={storeGoId} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStoreGoId(e.target.value.trim()); }}
                helperText={translate('Anahtarın bağlı olduğu şube kontrol edilir. Eşleşmezse satışlar alınmaz.')} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField fullWidth label={translate('İlk gün')} type="date" value={startFrom} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStartFrom(e.target.value); }} InputLabelProps={{ shrink: true }} />
                <TextField fullWidth label={translate('Son gün|aralık')} type="date" value={endDate} disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setEndDate(e.target.value); }} InputLabelProps={{ shrink: true }} inputProps={{ min: startFrom }} />
              </Stack>
              <Alert severity="warning">{translate('Önizleme yalnız ilk iş gününü kontrol eder. Önce kapanmış tek bir gün seçin. Satış, iade, iptal ve net tutarı GoPOS gün sonuyla karşılaştırın. Gece yarısından sonra kapanan şubede kapanış saatine kadar olan fişler önceki güne girer. İki tarih de dahildir. Satışlar raporlara girer. Yeni sipariş, tahsilat veya mutfak fişi oluşmaz.')}</Alert>
            </>
          ) : <>
          <TextField label={translate('Kasadaki şube kimliği (isteğe bağlı)')} value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} helperText={translate('Kasa hesabınızda birden çok şube varsa bu şubenin kimliği. Bağlantıyı denediğinizde liste görünür.')} />
          <TextField
            label={translate('Şu tarihten itibaren al (isteğe bağlı)')}
            type="date"
            value={startFrom}
            disabled={test.isPending || create.isPending} onChange={(e) => { test.reset(); setStartFrom(e.target.value); }}
            InputLabelProps={{ shrink: true }}
            helperText={translate('Boş bırakırsanız son 24 saatten başlar. Geçmişi almak daha çok istek harcar.')}
          />
          <TextField select label={translate('Çekme sıklığı')} value={every} onChange={(e) => setEvery(Number(e.target.value))}>
            {SYNC_CHOICES.map((m) => (
              <MenuItem key={m} value={m}>
                {translate('{sure}da bir', { sure: minutesText(m) })}
              </MenuItem>
            ))}
          </TextField>
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="outlined" onClick={() => test.mutate()} disabled={!ready || test.isPending || create.isPending}>
          {test.isPending ? translate('Deneniyor…') : translate('Bağlantıyı dene')}
        </Button>
        <Button variant="contained" onClick={() => create.mutate(undefined, { onSuccess: onClose })} disabled={!ready || create.isPending || test.isPending || (history && !test.isSuccess)}>
          {history ? translate('Aktarımı başlat') : translate('Bağla')}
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

  if (!selected) return <EmptyState title={translate('Eşlenecek kaynak yok')} text={translate('Önce bir kasa bağlayın ya da satış kaynağı ekleyin. Kasadan gelen ürün, kategori, KDV, ödeme ve garson adları burada listelenir.')} />;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} useFlexGap flexWrap={{ md: 'wrap' }} alignItems={{ md: 'center' }}>
        <TextField select size="small" label={translate('Kaynak')} value={selected.id} onChange={(e) => onSource(e.target.value)} sx={{ minWidth: 240 }}>
          {sources.map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name}
              {unmappedTotal(s) > 0 ? ' ' + translate('({n} eşlenmemiş)', { n: unmappedTotal(s) }) : ''}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Tür')} value={kind} onChange={(e) => setKind(e.target.value as PosMappingKind | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {MAPPING_KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {translate(MAPPING_KIND_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label={translate('Ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 180 }} />
        <FormControlLabel control={<Switch checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />} label={translate('Yalnızca eşlenmemiş')} />
        <Box sx={{ flex: 1 }} />
        <Button onClick={() => setCategoriesOpen(true)}>{translate('Kategorileri düzenle')}</Button>
        <Tooltip title={translate('Eski satışlardaki adları yeniden okur ve yeni eşlemeleri geçmiş satışlara da uygular.')}>
          <span>
            <Button variant="outlined" onClick={() => rescan.mutate()} disabled={rescan.isPending}>
              {rescan.isPending ? translate('Taranıyor…') : translate('Geçmişi yeniden tara')}
            </Button>
          </span>
        </Tooltip>
      </Stack>
      <ErrorAlert error={list.error ?? rescan.error} />
      {rescan.data && (
        <Alert severity="success" onClose={() => rescan.reset()}>
          {rescan.data.newValues > 0 ? translate('{n} yeni ad bulundu.', { n: rescan.data.newValues }) : translate('Yeni ad bulunmadı.')}
          {rescan.data.remaining && ' ' + translate('Çok satış var; kalanı için bir kez daha tarayın.')}
        </Alert>
      )}
      {list.isPending && <Loading />}
      {list.data && list.data.items.length === 0 && (
        <EmptyState
          title={onlyMissing ? translate('Eşlenmemiş kayıt yok') : translate('Henüz kayıt yok')}
          text={onlyMissing ? translate('Bu kaynaktan gelen bütün adların bizde karşılığı var.') : translate('Kasadan satış geldikçe ürün, kategori, KDV, ödeme ve garson adları burada görünür.')}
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
      <Table size="small" aria-label={translate('Eşlemeler')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Kasadaki ad')}</TableCell>
            <TableCell>{translate('Tür')}</TableCell>
            <TableCell align="right">{translate('Görülme')}</TableCell>
            <TableCell sx={{ minWidth: 240 }}>{translate('Bizdeki karşılığı')}</TableCell>
            <TableCell align="right">{translate('Yoksay')}</TableCell>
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
        label={translate('Kategori')}
        value={m.categoryId ?? ''}
        onChange={(e) => set({ categoryId: e.target.value || null })}
        helperText={!m.categoryId && m.target.via ? translate('Kasadaki "{kategori}" kategorisinden: {hedef}', { kategori: m.target.via ?? '', hedef: m.target.label ?? '' }) : undefined}
      >
        <MenuItem value="">{m.kind === 'PRODUCT' ? translate('Kasadaki kategorisine göre') : translate('Seçilmedi')}</MenuItem>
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
      <TextField select size="small" fullWidth label={translate('KDV oranı')} value={m.taxRate === null ? '' : String(m.taxRate)} onChange={(e) => set({ taxRate: e.target.value === '' ? null : Number(e.target.value) })}>
        <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
        {choices.map((r) => (
          <MenuItem key={r} value={String(r)}>
            %{fmtNumber(r, 3)}
          </MenuItem>
        ))}
      </TextField>
    );
  } else if (m.kind === 'PAYMENT') {
    editor = (
      <TextField select size="small" fullWidth label={translate('Ödeme türü')} value={m.paymentMethod ?? ''} onChange={(e) => set({ paymentMethod: e.target.value as PaymentKey })}>
        {m.paymentMethod === null && (
          <MenuItem value="" disabled>
            {translate('Seçilmedi')}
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
    const members = m.membershipId && !data.members.some((x) => x.id === m.membershipId) ? [...data.members, { id: m.membershipId, name: m.target.label ?? translate('Ayrılmış kişi') }] : data.members;
    editor = (
      <Stack spacing={0.5}>
        <TextField
          select
          size="small"
          fullWidth
          label={translate('Personel')}
          value={m.membershipId ?? ''}
          onChange={(e) => set({ membershipId: e.target.value || null })}
          helperText={m.memberDisabled ? translate('Bu kişi artık aktif değil.') : undefined}
        >
          <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
          {members.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name}
            </MenuItem>
          ))}
        </TextField>
        {m.suggestion && (
          <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => set({ membershipId: m.suggestion!.id })}>
            {translate('{ad} olarak eşle', { ad: m.suggestion.name })}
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
            {translate('Otomatik eşlendi')}
          </Typography>
        )}
        {save.error && (
          <Typography variant="caption" color="error" component="div">
            {errorText(save.error)}
          </Typography>
        )}
      </TableCell>
      <TableCell>{translate(MAPPING_KIND_LABEL[m.kind])}</TableCell>
      <TableCell align="right">{fmtNumber(m.seenCount, 3)}</TableCell>
      <TableCell>{m.ignored ? <Typography variant="body2" color="text.secondary">{translate('Yoksayılıyor')}</Typography> : editor}</TableCell>
      <TableCell align="right">
        <Switch
          size="small"
          checked={m.ignored}
          onChange={(e) => set({ ignored: e.target.checked })}
          inputProps={{ 'aria-label': translate('{ad} yoksay', { ad: m.externalLabel }) }}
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
    <Dialog open onClose={create.isPending || archive.isPending || rename.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Kategoriler')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Raporlarda kullanılacak kategoriler. Kasadaki kategori ve ürünleri bunlara bağlarsınız; kasadaki adla aynı olanlar kendiliğinden bağlanır.')}
        </Typography>
        <ErrorAlert error={list.error ?? create.error ?? archive.error ?? rename.error} />
        {create.data && create.data.autoLinked > 0 && (
          <Alert severity="success" sx={{ mb: 2 }} onClose={() => create.reset()}>
            {translate('Kasadaki aynı adlı {n} kategori bağlandı.', { n: create.data.autoLinked })}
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
          <TextField size="small" label={translate('Yeni kategori')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} fullWidth />
          <Button type="submit" variant="contained" disabled={!name.trim() || create.isPending}>
            {translate('Ekle')}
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
                inputProps={{ 'aria-label': translate('{name} adı', { name: c.name }), maxLength: 80 }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== c.name) rename.mutate({ id: c.id, name: v });
                }}
              />
              <IconButton aria-label={translate('{name} kategorisini kaldır', { name: c.name })} onClick={() => setArchiving(c)}>
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Stack>
          ))}
          {list.data?.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {translate('Henüz kategori yok.')}
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending || archive.isPending || rename.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
      <ConfirmDialog
        open={!!archiving}
        title={translate('Kategori kaldırılsın mı?')}
        text={translate('"{ad}" listeden kalkar ve ona bağlı kasa adlarının eşlemesi boşalır. Geçmiş satışlar silinmez.', { ad: archiving?.name ?? '' })}
        confirmLabel={translate('Kaldır')}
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
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} useFlexGap flexWrap={{ md: 'wrap' }} alignItems={{ md: 'center' }}>
        <TextField size="small" type="date" label={translate('Başlangıç')} value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label={translate('Bitiş')} value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} error={!rangeOk} />
        <TextField select size="small" label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
          {openBranches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={() => setEntering(true)} disabled={!openBranches.length}>
          {translate('Z raporu gir')}
        </Button>
      </Stack>
      {!rangeOk && <Alert severity="warning">{translate('Başlangıç bitişten sonra olamaz.')}</Alert>}

      <SectionCard
        title={translate('Gün sonu raporları')}
        subtitle={translate('Kasanın Z raporundaki toplam ile buraya gelen satışların toplamı. Kasa Z raporunu kendisi gönderiyorsa burada kendiliğinden görünür; göndermiyorsa elle girebilirsiniz.')}
        action={groups.length > 0 ? <StatusBadge status={mismatched.length ? 'critical' : 'ahead'} label={mismatched.length ? translate('{n} gün tutmuyor', { n: mismatched.length }) : translate('Hepsi tutuyor')} /> : undefined}
      >
        <ErrorAlert error={closes.error ?? remove.error} />
        {closes.isPending && rangeOk && <Loading />}
        {closes.data && groups.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {translate('Bu aralıkta gün sonu raporu yok.')}
          </Typography>
        )}
        {groups.length > 0 && (
          <Typography variant="body2" aria-label={translate('Mutabakat özeti')} sx={{ mb: 1.5 }}>
            {reconcileText(summary)}
            {worstText(summary) && ` ${worstText(summary)}`}
          </Typography>
        )}
        {missingZ.length > 0 && (
          <Typography variant="body2" color="warning.main" aria-label={translate('Eksik Z raporları')} sx={{ mb: 1.5 }}>
            {translate('Z raporu olmayan gün: {gunler}. Bu günler karşılaştırılamaz; kasa göndermiyorsa Z raporunu elle girin.', { gunler: missingZText(missingZ) })}
          </Typography>
        )}
        {groups.length > 0 && (
          <TableContainer>
            <Table size="small" aria-label={translate('Gün sonu raporları')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Gün')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell align="right">{translate('Z raporu')}</TableCell>
                  <TableCell align="right">{translate('Bizdeki')}</TableCell>
                  <TableCell align="right">{translate('Fark')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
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
                          {translate('{n} fiş', { n: g.zReceipts })}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {fmtTl(g.ourTotal)}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {translate('{n} fiş', { n: g.ourReceipts })}
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: g.status === 'MISMATCH' ? 600 : undefined }}>
                      {fmtSignedTl(g.diff)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={g.status === 'OK' ? 'ahead' : 'critical'} label={g.status === 'OK' ? translate('Tutuyor') : translate('Tutmuyor')} />
                    </TableCell>
                    <TableCell align="right">
                      {g.closes.map((c) => (
                        <Tooltip
                          key={c.id}
                          title={`${c.zNo ? translate('Z {no}', { no: c.zNo }) + ' · ' : ''}${fmtTl(c.total)} · ${c.origin === 'MANUAL' ? (c.enteredByName ? translate('{kisi} girdi', { kisi: c.enteredByName }) : translate('elle girildi')) : translate('kasadan geldi')}`}
                        >
                          <IconButton size="small" aria-label={(c.zNo ? translate('{tarih} {sube} raporunu sil (Z {no})', { tarih: fmtDate(g.businessDate), sube: g.branchName, no: c.zNo }) : translate('{tarih} {sube} raporunu sil', { tarih: fmtDate(g.businessDate), sube: g.branchName }))} onClick={() => setRemoving({ id: c.id, text: `${fmtDate(g.businessDate)} ${g.branchName}${c.zNo ? ', ' + translate('Z {no}', { no: c.zNo }) : ''}` })}>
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
            {translate('Fark çoğunlukla kasaya geç düşen, iptal edilen ya da eşlenmemiş satışlardan gelir. Aşağıdaki tutarı hatalı fişlere ve o günün satış listesine bakın.')}
          </Typography>
        )}
      </SectionCard>

      <SectionCard
        title={translate('Tutarı hatalı fişler')}
        subtitle={translate('Ödemelerin ya da kalemlerin toplamı fiş toplamını tutmayan fişler.')}
        action={
          posMismatch.data ? (
            <StatusBadge
              status={posMismatch.data.count ? 'critical' : 'ahead'}
              label={(posMismatch.data.checked !== undefined ? translate('POS fişleri: {n} hatalı / {toplam}', { n: posMismatch.data.count, toplam: posMismatch.data.checked }) : translate('POS fişleri: {n} hatalı', { n: posMismatch.data.count }))}
            />
          ) : undefined
        }
      >
        <ErrorAlert error={flagged.error} />
        {flagged.isPending && rangeOk && <Loading />}
        {flagged.data && flagged.data.items.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {translate('Bu aralıkta tutarı hatalı fiş yok.')}
          </Typography>
        )}
        {flagged.data && flagged.data.items.length > 0 && (
          <TableContainer>
            <Table size="small" aria-label={translate('Tutarı hatalı fişler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Fiş')}</TableCell>
                  <TableCell>{translate('Zaman')}</TableCell>
                  <TableCell>{translate('Şube')}</TableCell>
                  <TableCell align="right">{translate('Fiş toplamı')}</TableCell>
                  <TableCell align="right">{translate('Ödemeler')}</TableCell>
                  <TableCell align="right">{translate('Kalemler|belge')}</TableCell>
                  <TableCell>{translate('Sorun')}</TableCell>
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
            {translate('İlk 200 fiş gösteriliyor. Aralığı daraltın.')}
          </Typography>
        )}
      </SectionCard>

      {entering && <DayCloseDialog sources={sources} branches={openBranches} defaultBranch={branchId} defaultDay={to} onClose={() => setEntering(false)} />}
      <ConfirmDialog
        open={!!removing}
        title={translate('Gün sonu raporu silinsin mi?')}
        text={translate('{rapor} raporu silinir. Satışlar etkilenmez.', { rapor: removing?.text ?? '' })}
        confirmLabel={translate('Sil')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('Z raporu gir')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        {result ? (
          <Alert severity={result.status === 'OK' ? 'success' : 'warning'} sx={{ mt: 1 }}>
            {result.status === 'OK'
              ? translate('Tutuyor. Z raporu {z}, buraya gelen satışlar {bizde}.', { z: fmtTl(result.zTotal), bizde: fmtTl(result.ourTotal) })
              : translate('Tutmuyor: Z raporu {z}, buraya gelen satışlar {bizde}, fark {fark}.', { z: fmtTl(result.zTotal), bizde: fmtTl(result.ourTotal), fark: fmtSignedTl(result.diff) })}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label={translate('Şube')} value={branchId} onChange={(e) => { setBranchId(e.target.value); setSourceId(''); }}>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
            {branchSources.length > 1 && (
              <TextField select label={translate('Kasa (isteğe bağlı)')} value={sourceId} onChange={(e) => setSourceId(e.target.value)} helperText={translate('Şubede birden çok kasa varsa raporun hangisine ait olduğu.')}>
                <MenuItem value="">{translate('Şubenin bütün satışları')}</MenuItem>
                {branchSources.map((s) => (
                  <MenuItem key={s.id} value={s.id}>
                    {s.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField type="date" label={translate('Gün')} value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} InputLabelProps={{ shrink: true }} helperText={translate('Gece yarısından sonra kapanan günlerde açılış günü.')} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={translate('Z no (isteğe bağlı)')} value={zNo} onChange={(e) => setZNo(e.target.value)} inputProps={{ maxLength: 40 }} fullWidth />
              <TextField label={translate('Fiş sayısı (isteğe bağlı)')} value={receipts} onChange={(e) => setReceipts(e.target.value)} inputProps={{ inputMode: 'numeric' }} fullWidth />
            </Stack>
            <TextField label={translate('Z toplamı (TL)')} value={total} onChange={(e) => setTotal(e.target.value)} error={!!total && totalTl === null} inputProps={{ inputMode: 'decimal' }} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={translate('Nakit (isteğe bağlı)')} value={cash} onChange={(e) => setCash(e.target.value)} error={cashTl === null} fullWidth inputProps={{ inputMode: 'decimal' }} />
              <TextField label={translate('Kart (isteğe bağlı)')} value={card} onChange={(e) => setCard(e.target.value)} error={cardTl === null} fullWidth inputProps={{ inputMode: 'decimal' }} />
            </Stack>
            <TextField label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }} multiline minRows={2} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={onClose} disabled={save.isPending}>
            {translate('Kapat')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
            <Button variant="contained" onClick={() => save.mutate()} disabled={!valid || save.isPending}>
              {translate('Kaydet ve karşılaştır')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
