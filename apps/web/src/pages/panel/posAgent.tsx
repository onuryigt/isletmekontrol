/**
 * Kasa bağlantı merkezinin "Yerel ajan" ve "Olay günlüğü" sekmeleri (52. aşama).
 *
 * Yerel ajan: kasa bilgisayarında çalışan küçük program. Kasanın dışa verdiği
 * klasörü okur, satışları kasa anahtarıyla gönderir, internet kesilirse
 * kuyrukta bekletir. Buradan kurulur (yapılandırma dosyası), izlenir (son
 * sinyal, kuyruk) ve kaldırılır.
 *
 * Olay günlüğü: her gönderim, çekme ve ret tek satır. Ret satırında hata
 * kodu ve "Ne yapmalı?" kılavuzu.
 */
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
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { Branch, Business, ErrorGuideEntry, PosAgentInfo, PosAgentSetupResult, PosSource, SourceEventKind, SourceEventOutcome, SourceEventPage } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { FilterRow, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import {
  AGENT_STATUS,
  dayEdge,
  durationText,
  EVENT_KIND_LABEL,
  EVENT_KINDS,
  eventCountsText,
  OUTCOME_LABEL,
  OUTCOME_STATUS,
  query,
} from '../../lib/apiAccess';
import { saveBlob } from '../../lib/download';
import { fmtDateTime, fmtNumber } from '../../lib/format';
import { ago } from '../../lib/posHub';
import { useAccountMutation } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { AgentFaultsSection } from './posAgentFaults';
import { numberFormat, t } from '../../i18n';

const AGENT_KEYS = ['pos-agents', 'pos-hub', 'sales-sources', 'pos-agent-faults'];

// ---------------------------------------------------------------------------
// Yerel ajan
// ---------------------------------------------------------------------------

export function AgentsTab({ sources, businesses, branches, focus }: { sources: PosSource[]; businesses: Business[]; branches: Branch[]; focus: string | null }) {
  const { api, accountId } = useSession();
  const agents = useQuery({ queryKey: ['pos-agents', accountId], queryFn: () => api.get<PosAgentInfo[]>('/pos-hub/agents'), enabled: !!accountId });
  const [setup, setSetup] = useState(false);
  const [removing, setRemoving] = useState<PosAgentInfo | null>(null);
  const [pkgError, setPkgError] = useState<unknown>(null);
  const [pkgBusy, setPkgBusy] = useState(false);
  const remove = useAccountMutation<string>((a, id) => a.delete(`/pos-hub/agents/${id}`), AGENT_KEYS);

  const downloadPackage = async () => {
    setPkgBusy(true);
    setPkgError(null);
    try {
      const { blob, filename } = await api.download('/pos-hub/agents/package', 'kasa-ajani.zip');
      saveBlob(blob, filename);
    } catch (e) {
      setPkgError(e);
    } finally {
      setPkgBusy(false);
    }
  };

  const list = agents.data ?? [];
  const shown = focus ? list.filter((a) => a.sourceId === focus) : list;
  const counts = { ok: list.filter((a) => a.status === 'OK').length, late: list.filter((a) => a.status === 'LATE').length, down: list.filter((a) => a.status === 'DOWN' || a.status === 'NEVER').length };

  return (
    <Stack spacing={2}>
      <SectionCard
        title={t('Kasa bilgisayarına yerel ajan kurun')}
        subtitle={t('Kasanız satışları kendisi gönderemiyorsa, kasanın dışa verdiği dosyaları okuyup buraya gönderen küçük bir program kurulur.')}
        action={
          <Button variant="contained" onClick={() => setSetup(true)} disabled={!businesses.length}>
            {t('Ajan kur')}
          </Button>
        }
      >
        <Box component="ol" sx={{ m: 0, pl: 2.5, color: 'text.secondary', fontSize: 14, '& li': { mb: 0.5 } }}>
          <li>{t('Kasa bilgisayarında Node.js 20 ya da üstü kurulu olmalı (nodejs.org, ücretsiz).')}</li>
          <li>{t('"Ajan kur" ile şubeyi ve kasanın dışa verdiği klasörü seçin; yapılandırma dosyasını indirin. İçindeki anahtar bir daha gösterilmez.')}</li>
          <li>{t('Programı indirip açın, yapılandırma dosyasını programın klasörüne koyun.')}</li>
          <li>{t('Windows\'ta kur.cmd dosyasını çalıştırın: ajan oturum açılınca kendiliğinden başlar. İlk sinyal birkaç dakikada burada görünür.')}</li>
        </Box>
        <ErrorAlert error={pkgError} />
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Button variant="outlined" onClick={downloadPackage} disabled={pkgBusy}>
            {pkgBusy ? t('Hazırlanıyor…') : t('Programı indir')}
          </Button>
        </Stack>
      </SectionCard>

      <ErrorAlert error={agents.error ?? remove.error} />
      {agents.isPending && <Loading />}
      {agents.data && list.length === 0 && (
        <EmptyState title={t('Henüz kurulu ajan yok')} text={t('Kurulan her ajan dakikada bir sinyal gönderir; son sinyal, kuyruktaki dosya sayısı ve son hata burada görünür.')} />
      )}
      {list.length > 0 && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={t('Çalışan')} value={counts.ok} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={t('Gecikti')} value={counts.late} trend={counts.late ? 'bad' : 'neutral'} note={t('5 dakikadır sinyal yok')} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={t('Koptu ya da hiç bağlanmadı')} value={counts.down} trend={counts.down ? 'bad' : 'neutral'} note={t('30 dakikadır sinyal yok')} />
            </Grid>
          </Grid>
          <TableContainer>
            <Table size="small" aria-label={t('Yerel ajanlar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Ajan')}</TableCell>
                  <TableCell>{t('Şube ve kaynak')}</TableCell>
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell>{t('Son sinyal')}</TableCell>
                  <TableCell align="right">{t('Kuyruk')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((a) => {
                  const st = AGENT_STATUS[a.status];
                  return (
                    <TableRow key={a.id} data-testid={`pos-agent-${a.id}`}>
                      <TableCell>
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                          {a.name || a.hostname || a.keyName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {[a.hostname, a.platform, a.version ? t('sürüm {version}', { version: a.version }) : null, a.keyPrefix].filter(Boolean).join(' · ')}
                        </Typography>
                        {a.lastError && (
                          <Typography variant="caption" color="error" component="div">
                            {t('Son hata: {hata}', { hata: a.lastError })}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>
                        {a.branchName}
                        <Typography variant="caption" color="text.secondary" component="div">
                          {a.sourceName}
                          {a.sourcePaused ? ' ' + t('(duraklatıldı)') : ''}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={a.keyRevoked ? 'locked' : st.status} label={a.keyRevoked ? t('Anahtar iptal') : st.label} />
                      </TableCell>
                      <TableCell>{a.lastHeartbeatAt ? <span title={fmtDateTime(a.lastHeartbeatAt)}>{ago(a.lastHeartbeatAt)}</span> : t('yok')}</TableCell>
                      <TableCell align="right">{fmtNumber(a.queueLength, 3)}</TableCell>
                      <TableCell align="right">
                        <Button size="small" color="error" onClick={() => setRemoving(a)}>
                          {t('Kaldır')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
      <AgentFaultsSection />
      {setup && <AgentSetupDialog sources={sources} businesses={businesses} branches={branches} onClose={() => setSetup(false)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('Ajan listeden kaldırılsın mı?')}
        text={t('Ajan bu listeden silinir. Kasa bilgisayarında hâlâ çalışıyorsa bir sonraki sinyalde yeniden görünür; tamamen durdurmak için o bilgisayarda kaldir.cmd çalıştırın ya da kaynağın kasa anahtarını iptal edin.')}
        confirmLabel={t('Kaldır')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
        onClose={() => setRemoving(null)}
      />
    </Stack>
  );
}

function AgentSetupDialog({ sources, businesses, branches, onClose }: { sources: PosSource[]; businesses: Business[]; branches: Branch[]; onClose(): void }) {
  const [businessId, setBusinessId] = useState(businesses.length === 1 ? businesses[0].id : '');
  const open = branches.filter((b) => b.businessId === businessId && !b.archivedAt);
  const [branchId, setBranchId] = useState(open.length === 1 ? open[0].id : '');
  const [adapter, setAdapter] = useState<'klasor' | 'ornek'>('klasor');
  const [folder, setFolder] = useState('');
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [mappingFrom, setMappingFrom] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [name, setName] = useState('');
  const apiSources = sources.filter((s) => s.kind === 'API' && s.businessId === businessId);
  const fileSources = sources.filter((s) => s.kind === 'FILE' && s.businessId === businessId);
  const run = useAccountMutation<void, PosAgentSetupResult>(
    (a) =>
      a.post('/pos-hub/agents/setup', {
        businessId,
        branchId,
        adapter,
        ...(sourceId ? { sourceId } : {}),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(adapter === 'klasor' ? { folder: folder.trim(), format, ...(format === 'csv' && mappingFrom ? { mappingFromSourceId: mappingFrom } : {}) } : {}),
      }),
    AGENT_KEYS,
  );
  const result = run.data;
  const ready = !!businessId && !!branchId && (adapter === 'ornek' || (folder.trim().length > 0 && (format === 'json' || !!mappingFrom)));

  const saveConfig = () => {
    if (!result) return;
    saveBlob(new Blob([JSON.stringify(result.config, null, 2)], { type: 'application/json' }), result.fileName);
  };

  if (result) {
    return (
      <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{t('Yapılandırma hazır')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t('Dosyadaki kasa anahtarı ({onek}…) yalnızca şimdi indirilebilir. Pencereyi kapatmadan indirin; kaybederseniz yeni bir yapılandırma üretin.', { onek: result.keyPrefix })}
          </Alert>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {result.sourceCreated ? t('Ajan "{kaynak}" kaynağına gönderecek (yeni açıldı). Dosyayı ajan programının klasörüne "{dosya}" adıyla koyun ve kur.cmd dosyasını çalıştırın.', { kaynak: result.sourceName, dosya: result.fileName }) : t('Ajan "{kaynak}" kaynağına gönderecek. Dosyayı ajan programının klasörüne "{dosya}" adıyla koyun ve kur.cmd dosyasını çalıştırın.', { kaynak: result.sourceName, dosya: result.fileName })}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('İlk denemede "node bin/kasa-ajani.js --sina" komutu bağlantıyı ve klasörü sınar, hiçbir şey göndermez.')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={run.isPending}>{t('Kapat')}</Button>
          <Button variant="contained" onClick={saveConfig}>
            {t('Yapılandırmayı indir')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={run.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Yerel ajan kur')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={run.error} />
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            select
            label={t('İşletme')}
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              const next = branches.filter((b) => b.businessId === e.target.value && !b.archivedAt);
              setBranchId(next.length === 1 ? next[0].id : '');
              setSourceId('');
              setMappingFrom('');
            }}
          >
            {businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={!businessId}>
            {open.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <RadioGroup value={adapter} onChange={(e) => setAdapter(e.target.value as 'klasor' | 'ornek')}>
            <FormControlLabel value="klasor" control={<Radio />} label={t('Klasör: kasanın dışa verdiği JSON ya da CSV dosyalarını okur')} />
            <FormControlLabel value="ornek" control={<Radio />} label={t('Deneme: kasa olmadan örnek fişlerle kurulumu sınar (satış yazmaz, deneme olarak gönderir)')} />
          </RadioGroup>
          {adapter === 'klasor' && (
            <>
              <TextField
                label={t('Klasör yolu')}
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="C:\\KasaVerisi\\Disari"
                helperText={t('Kasa bilgisayarındaki yol. Okunan dosyalar alt klasöre taşınır, silinmez.')}
                inputProps={{ maxLength: 300 }}
              />
              <TextField select label={t('Dosya biçimi')} value={format} onChange={(e) => setFormat(e.target.value as 'json' | 'csv')}>
                <MenuItem value="json">{t('JSON (kasa bağlantısı biçimi)')}</MenuItem>
                <MenuItem value="csv">{t('CSV')}</MenuItem>
              </TextField>
              {format === 'csv' && (
                <TextField
                  select
                  label={t('Sütun eşlemesi')}
                  value={mappingFrom}
                  onChange={(e) => setMappingFrom(e.target.value)}
                  helperText={
                    fileSources.length
                      ? t('CSV sütunları, daha önce elle yüklediğiniz dosya kaynağının eşlemesiyle okunur.')
                      : t('Önce Satış kaynakları sayfasında bu kasanın bir CSV dosyasını yükleyip sütunları eşleyin.')
                  }
                >
                  {fileSources.map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </>
          )}
          {apiSources.length > 0 && (
            <TextField select label={t('Gönderilecek kaynak')} value={sourceId} onChange={(e) => setSourceId(e.target.value)} helperText={t('Boş bırakılırsa "Yerel kasa ajanı" kaynağı kullanılır ya da açılır.')}>
              <MenuItem value="">{t('Yerel kasa ajanı (otomatik)')}</MenuItem>
              {apiSources.map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField label={t('Ajan adı (isteğe bağlı)')} value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 80 }} helperText={t('Örneğin: Kasa 1. Boş bırakılırsa şube adı kullanılır.')} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={run.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => run.mutate()} disabled={!ready || run.isPending}>
          {t('Yapılandırma üret')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Olay günlüğü
// ---------------------------------------------------------------------------

type GoFn = (next: Partial<Record<'sekme' | 'kaynak' | 'sonuc' | 'tur' | 'kod' | 'bas' | 'bit', string | null>>) => void;

export function useErrorGuide() {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos-error-guide', accountId], queryFn: () => api.get<ErrorGuideEntry[]>('/pos-hub/error-guide'), enabled: !!accountId, staleTime: 3_600_000 });
}

export function EventsTab({ sources, params, go }: { sources: PosSource[]; params: URLSearchParams; go: GoFn }) {
  const { api, accountId } = useSession();
  const sourceId = params.get('kaynak') ?? '';
  const outcome = (params.get('sonuc') ?? '') as SourceEventOutcome | '';
  const kind = (params.get('tur') ?? '') as SourceEventKind | '';
  const code = params.get('kod') ?? '';
  const from = params.get('bas') ?? '';
  const to = params.get('bit') ?? '';
  const [guide, setGuide] = useState<string | null>(null);
  const filters = { sourceId, outcome, kind, errorCode: code, from: dayEdge(from, 'start'), to: dayEdge(to, 'end') };
  const events = useInfiniteQuery({
    queryKey: ['pos-events', accountId, filters],
    queryFn: ({ pageParam }) => api.get<SourceEventPage>(`/pos-hub/events${query({ ...filters, cursor: pageParam ?? undefined, limit: 100 })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!accountId,
  });
  const first = events.data?.pages[0];
  const items = events.data?.pages.flatMap((p) => p.items) ?? [];
  const pushSources = sources.filter((s) => s.kind !== 'FILE');

  return (
    <Stack spacing={2}>
      <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
        <TextField select size="small" label={t('Kaynak')} value={sourceId} onChange={(e) => go({ kaynak: e.target.value || null })} sx={{ minWidth: 200 }}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {pushSources.map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Sonuç')} value={outcome} onChange={(e) => go({ sonuc: e.target.value || null })} sx={{ minWidth: 140 }}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {(Object.keys(OUTCOME_LABEL) as SourceEventOutcome[]).map((o) => (
            <MenuItem key={o} value={o}>
              {t(OUTCOME_LABEL[o])}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Tür')} value={kind} onChange={(e) => go({ tur: e.target.value || null })} sx={{ minWidth: 170 }}>
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {EVENT_KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {t(EVENT_KIND_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" type="date" label={t('Başlangıç')} value={from} onChange={(e) => go({ bas: e.target.value || null })} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label={t('Bitiş')} value={to} onChange={(e) => go({ bit: e.target.value || null })} InputLabelProps={{ shrink: true }} />
        {(sourceId || outcome || kind || code || from || to) && (
          <Button onClick={() => go({ kaynak: null, sonuc: null, tur: null, kod: null, bas: null, bit: null })}>{t('Süzgeçleri temizle')}</Button>
        )}
      </FilterRow>
      <Typography variant="body2" color="text.secondary">
        {t('Tarih seçilmezse son 7 gün gösterilir. Kayıtlar 90 gün tutulur; gönderilen verinin kendisi günlüğe yazılmaz, yalnızca sayısı ve sonucu.')}
      </Typography>
      <ErrorAlert error={events.error} />
      {events.isPending && <Loading />}
      {first && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kabul|durum')} value={numberFormat().format(first.totals.accepted)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Ret')} value={numberFormat().format(first.totals.rejected)} trend={first.totals.rejected ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Deneme (yazılmadı)')} value={numberFormat().format(first.totals.dryRun)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Ajan sinyali')} value={numberFormat().format(first.totals.heartbeat)} />
            </Grid>
          </Grid>
          {first.reasons.length > 0 && (
            <SectionCard title={t('Ret nedenleri')} subtitle={t('Seçili aralıkta en sık görülen hatalar. Nedene tıklayınca günlük o koda göre süzülür.')}>
              <Stack spacing={1}>
                {first.reasons.map((r) => (
                  <Stack key={r.code} direction="row" spacing={1} alignItems="center" data-testid={`pos-reason-${r.code}`}>
                    <Button size="small" aria-pressed={code === r.code} variant={code === r.code ? 'contained' : 'text'} onClick={() => go({ kod: code === r.code ? null : r.code })}>
                      {r.title || r.code}
                    </Button>
                    <Typography variant="body2" color="text.secondary">
                      {t('{n} kez', { n: fmtNumber(r.count, 3) })}{r.lastAt ? ', ' + t('son {zaman}', { zaman: ago(r.lastAt) }) : ''}
                    </Typography>
                    <Button size="small" onClick={() => setGuide(r.code)}>
                      {t('Ne yapmalı?')}
                    </Button>
                  </Stack>
                ))}
              </Stack>
            </SectionCard>
          )}
          {items.length === 0 ? (
            <EmptyState title={t('Bu süzgeçlere uyan olay yok')} text={t('Kasa programı ya da yerel ajan gönderim yaptıkça her biri burada bir satır olarak görünür.')} />
          ) : (
            <TableContainer>
              <Table size="small" aria-label={t('Olay günlüğü')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Zaman')}</TableCell>
                    <TableCell>{t('Kaynak')}</TableCell>
                    <TableCell>{t('Tür')}</TableCell>
                    <TableCell>{t('Sonuç')}</TableCell>
                    <TableCell>{t('Ayrıntı')}</TableCell>
                    <TableCell align="right">{t('Süre')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((e) => (
                    <TableRow key={e.id} data-testid={`pos-event-${e.id}`}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(e.at)}</TableCell>
                      <TableCell>
                        {e.sourceName}
                        <Typography variant="caption" color="text.secondary" component="div">
                          {[e.branchName, e.agentName ? t('ajan: {ajan}', { ajan: e.agentName }) : null, e.keyPrefix].filter(Boolean).join(' · ')}
                        </Typography>
                      </TableCell>
                      <TableCell>{t(EVENT_KIND_LABEL[e.kind])}</TableCell>
                      <TableCell>
                        <StatusBadge status={OUTCOME_STATUS[e.outcome]} label={t(OUTCOME_LABEL[e.outcome])} />
                      </TableCell>
                      <TableCell>
                        {e.errorCode ? (
                          <>
                            <Typography variant="body2">
                              {e.guideTitle ?? e.errorCode}
                              <Typography component="span" variant="caption" color="text.secondary">
                                {' '}
                                ({e.errorCode})
                              </Typography>
                            </Typography>
                            {e.message && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {e.message}
                              </Typography>
                            )}
                            <Button size="small" sx={{ px: 0 }} onClick={() => setGuide(e.errorCode)}>
                              {t('Ne yapmalı?')}
                            </Button>
                          </>
                        ) : (
                          eventCountsText(e) || e.message || ''
                        )}
                      </TableCell>
                      <TableCell align="right">{durationText(e.durationMs)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {events.hasNextPage && (
            <Box>
              <Button onClick={() => events.fetchNextPage()} disabled={events.isFetchingNextPage}>
                {events.isFetchingNextPage ? t('Yükleniyor…') : t('Daha fazla göster')}
              </Button>
            </Box>
          )}
        </>
      )}
      <Box>
        <Button onClick={() => setGuide('')}>{t('Arıza kılavuzunun tamamı')}</Button>
      </Box>
      {guide !== null && <ErrorGuideDialog code={guide} onClose={() => setGuide(null)} />}
    </Stack>
  );
}

/** Hata kodu kılavuzu: verilen kod öne çıkar; kod boşsa tüm kodlar. */
export function ErrorGuideDialog({ code, onClose }: { code: string; onClose(): void }) {
  const guide = useErrorGuide();
  const entries = guide.data ?? [];
  const one = code ? entries.find((g) => g.code === code) : undefined;
  const list = code ? (one ? [one] : []) : entries;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{one ? one.title : code ? t('Hata kodu {kod}', { kod: code }) : t('Arıza kılavuzu')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={guide.error} />
        {guide.isPending && <Loading />}
        {guide.data && code && !one && <Typography variant="body2">{t('Bu kod için kılavuzda kayıt yok. Hata iletisine bakın; sorun sürerse destekle iletişime geçin.')}</Typography>}
        <Stack spacing={2.5}>
          {list.map((g) => (
            <Box key={g.code}>
              {!one && (
                <Typography variant="subtitle2">
                  {g.title} <Typography component="span" variant="caption" color="text.secondary">({g.code})</Typography>
                </Typography>
              )}
              <Typography variant="body2" sx={{ mb: 1 }}>
                {g.cause}
              </Typography>
              <Box component="ol" sx={{ m: 0, pl: 2.5, fontSize: 14 }}>
                {g.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </Box>
              <Typography variant="caption" color="text.secondary">
                {g.retryable ? t('Sorun giderilince yerel ajan bekleyen veriyi kendiliğinden yeniden gönderir.') : t('Bu hata kendiliğinden düzelmez; yukarıdaki adımlar gerekir.')}
              </Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
