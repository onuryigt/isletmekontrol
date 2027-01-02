/**
 * Dış asistan bağlantısı (MCP): ChatGPT, Claude gibi asistanlar kişinin
 * kendi yetkisiyle bağlanır; ya elle oluşturulan anahtarla ya da bağlayıcının
 * onay ekranıyla (OAuth). Bağlantı varsayılan olarak yalnız okur; yazma
 * bağlantı başına açılır ve yalnız taslak ya da onay bekleyen öneri yazar.
 */
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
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
  FormGroup,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import {
  AI_INVALIDATE,
  type AiCategory,
  type AiConnection,
  type AiReadTool,
  type AiWriteTool,
  CATEGORY_LABEL,
  claudeCodeCommand,
  desktopConfig,
  mcpServerUrl,
  useAiOverview,
  useConnections,
} from '../../../lib/ai';
import { fmtDate, fmtDateTime, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { AiCallLog } from './AiCallLog';
import { AiWriteLog } from './AiWriteLog';
import { AssistantChanges } from './AssistantChanges';
import { categoryBody, CategoryChoice, hasCategory, NO_CATEGORY, pickOf, RenameDialog, WriteToolChoice, WriteToolsDialog } from './ConnectionPermissions';
import { ConnectGuideDialog, GuideCards, Readiness } from './ConnectGuide';
import { can } from '../../../lib/permissions';
import { t, tx } from '../../../i18n';

const STATUS_LABEL = { ACTIVE: tx('Etkin'), EXPIRED: tx('Süresi doldu'), REVOKED: tx('İptal edildi') } as const;
const STATUS_TONE = { ACTIVE: 'ahead', EXPIRED: 'behind', REVOKED: 'locked' } as const;

function CopyField({ label, value, multiline = false }: { label: string; value: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start">
      <TextField
        label={label}
        value={value}
        fullWidth
        size="small"
        multiline={multiline}
        slotProps={{ input: { readOnly: true, sx: { fontFamily: 'monospace', fontSize: 13 } } }}
      />
      <Tooltip title={copied ? t('Kopyalandı') : t('Kopyala')}>
        <IconButton aria-label={t('{alan} kopyala', { alan: label })} onClick={copy}>
          <ContentCopyIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

/** Bu kadar gün kala uyarılır; en kısa anahtar 7 günlüktür. */
const SOON_DAYS = 3;

/** Süresi dolan ya da dolmak üzere olan, yerine yenisi bağlanmamış kendi bağlantılarım. */
export const endingConnections = (items: AiConnection[]) =>
  items.filter((c) => c.mine && !c.archivedAt && !c.oauthPending && (c.status === 'EXPIRED' || (c.status === 'ACTIVE' && c.daysLeft <= SOON_DAYS)) &&
    !items.some((o) => o.mine && o.status === 'ACTIVE' && o.name === c.name && !o.oauthPending && o.expiresAt > c.expiresAt));

function CreateDialog({ open, from, onClose, maxDays, writeTools, readTools }: { open: boolean; /** Yeniden bağlanan bağlantı: adı ve izinleri dolu gelir. */ from?: AiConnection; onClose(): void; maxDays: number; /** Yoksa sunucu eski: gruplar eski biçimde seçilir. */ writeTools?: AiWriteTool[]; readTools?: AiReadTool[] }) {
  const [name, setName] = useState(from?.name ?? '');
  const [days, setDays] = useState(30);
  const [cats, setCats] = useState<AiCategory[]>(from?.categories ?? []);
  const [pick, setPick] = useState(from ? pickOf(from, readTools) : NO_CATEGORY);
  // Kişinin artık veremediği araç yeni bağlantıya taşınmaz; sunucu onu kabul etmez.
  const [tools, setTools] = useState<string[]>(from?.writeEnabled ? (from.writeTools ?? []).filter((n) => writeTools?.some((w) => w.name === n)) : []);
  const [created, setCreated] = useState<{ token: string; connection: AiConnection } | null>(null);
  const create = useAccountMutation((api, body: object) => api.post<{ token: string; connection: AiConnection }>('/ai/connections', body), AI_INVALIDATE);
  const close = () => {
    setName('');
    setDays(30);
    setCats([]);
    setPick(NO_CATEGORY);
    setTools([]);
    setCreated(null);
    create.reset();
    onClose();
  };
  const url = mcpServerUrl();
  return (
    <Dialog open={open} onClose={created || create.isPending ? undefined : close} maxWidth="sm" fullWidth>
      <DialogTitle>{created ? t('Bağlantı anahtarı hazır') : from ? t('{ad} yeniden bağlansın', { ad: from.name }) : t('Asistan bağla')}</DialogTitle>
      <DialogContent>
        {created ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">{t('Bu anahtar yalnızca şimdi gösterilir. Kopyalayıp asistanınıza girin; kaybederseniz bağlantıyı iptal edip yenisini oluşturun.')}</Alert>
            <CopyField label={t('Bağlantı anahtarı')} value={created.token} />
            <CopyField label={t('Sunucu adresi')} value={url} />
            <CopyField label={t('Yetkilendirme başlığı')} value={`Authorization: Bearer ${created.token}`} />
            <CopyField label={t('Claude Code komutu')} value={claudeCodeCommand(url, created.token)} />
            <CopyField label={t('Claude Desktop yapılandırması')} value={desktopConfig(url, created.token)} multiline />
            <Typography variant="body2" color="text.secondary">
              {t('Geçerlilik: {tarih} tarihine kadar.', { tarih: fmtDateTime(created.connection.expiresAt) })}
            </Typography>
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <ErrorAlert error={create.error} />
            {from && <Typography variant="body2" color="text.secondary">{from.status === 'ACTIVE' ? t('İzinler eskisi gibi seçili gelir. Yeni anahtarı asistana girin; eskisi süresi dolunca kendiliğinden kapanır.') : t('İzinler eskisi gibi seçili gelir. Yeni anahtarı asistana girince bağlantı yeniden çalışır.')}</Typography>}
            <TextField label={t('Bağlantı adı')} placeholder={t('Ör. Telefondaki ChatGPT')} value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} autoFocus required />
            <TextField select label={t('Geçerlilik')} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 30, 60, 90].filter((d) => d <= maxDays).map((d) => (
                <MenuItem key={d} value={d}>
                  {t('{n} gün', { n: d })}
                </MenuItem>
              ))}
            </TextField>
            {writeTools ? (
              <>
                <CategoryChoice options={Object.keys(CATEGORY_LABEL) as AiCategory[]} reports={readTools} value={pick} onChange={setPick} />
                <WriteToolChoice tools={writeTools} value={tools} onChange={setTools} />
              </>
            ) : <Box>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                {t('Erişilebilecek veri grupları')}
              </Typography>
              <FormGroup row>
                {(Object.keys(CATEGORY_LABEL) as AiCategory[]).map((c) => (
                  <FormControlLabel
                    key={c}
                    control={<Checkbox checked={cats.includes(c)} onChange={(e) => setCats(e.target.checked ? [...cats, c] : cats.filter((x) => x !== c))} />}
                    label={t(CATEGORY_LABEL[c])}
                  />
                ))}
              </FormGroup>
              <Typography variant="caption" color="text.secondary">
                {t('Hiçbiri seçilmezse bütün gruplar açılır. Her durumda asistan yalnızca sizin yetkinizdeki veriyi okur. Yazma, bağlantı oluştuktan sonra listeden ayrıca açılır.')}
              </Typography>
            </Box>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {created ? (
          <Button variant="contained" onClick={close}>
            {t('Tamam, anahtarı kopyaladım')}
          </Button>
        ) : (
          <>
            <Button onClick={close} disabled={create.isPending}>{t('Vazgeç')}</Button>
            <Button
              variant="contained"
              disabled={!name.trim() || create.isPending || (!!writeTools && !hasCategory(pick, readTools))}
              onClick={() => create.mutate({ name: name.trim(), days, ...(writeTools ? { ...categoryBody(pick, readTools), writeTools: tools } : cats.length ? { categories: cats } : {}) }, { onSuccess: (r) => setCreated(r) })}
            >
              {t('Anahtar oluştur')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function AiConnectionsTab() {
  // Görüntüleme oturumunda sunucu yazmayı reddeder: düğmeler baştan kapalı gelir.
  const locked = !!useSession().view;
  const { data: access } = useAccess();
  const [archived, setArchived] = useState(false);
  const [all, setAll] = useState(false);
  const list = useConnections({ all, archived });
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState<'chatgpt' | 'claude' | null>(null);
  const [again, setAgain] = useState<AiConnection | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'revoke' | 'archive' | 'archiveInactive'; c?: AiConnection } | null>(null);
  const act = useAccountMutation((api, v: { kind: 'revoke' | 'archive' | 'archiveInactive'; id?: string }) => {
    if (v.kind === 'archiveInactive') return api.post(`/ai/connections/archive-inactive${all ? '?all=true' : ''}`);
    return api.post(`/ai/connections/${v.id}/${v.kind}`);
  }, AI_INVALIDATE);
  const overview = useAiOverview().data;
  const external = overview?.externalAssistants;
  // Her veri grubundan bir soru; öne çıkanlar önce. Liste zaten kişinin yetkisine göre gelir.
  const examples = [...(overview?.presets ?? [])].sort((a, b) => Number(b.featured) - Number(a.featured))
    .filter((p, i, all) => all.findIndex((x) => x.category === p.category) === i).slice(0, 6);
  const [renaming, setRenaming] = useState<AiConnection | null>(null);
  const [writing, setWriting] = useState<{ c: AiConnection; add?: string[] } | null>(null);
  const [confirmWrite, setConfirmWrite] = useState<AiConnection | null>(null);
  const toggle = useAccountMutation((api, v: { id: string; enabled: boolean }) => api.put(`/ai/connections/${v.id}/write`, { enabled: v.enabled }), AI_INVALIDATE);

  if (list.isPending) return <Loading rows={4} />;
  if (list.error) return <ErrorAlert error={list.error} onRetry={() => list.refetch()} />;
  const d = list.data!;
  const url = mcpServerUrl();
  const ending = archived ? [] : endingConnections(d.items);
  const canCreate = !locked && d.connectionsEnabled && d.totals.active < d.maxActive && external?.canConnect !== false;
  const inactive = d.totals.revoked + d.totals.expired;

  return (
    <Stack spacing={3}>
      {locked && <Alert severity="info">{t('Salt okunur görüntüleme: bağlantılar ve öneriler burada değiştirilemez.')}</Alert>}
      {!d.connectionsEnabled && (!external || locked || d.items.length > 0) && <Alert severity="info">{t('Dış asistan bağlantısı yapay zekâ ayarlarında kapalı. Var olan bağlantılar şu an çalışmaz.')}</Alert>}
      {external && !locked && (
        <Readiness list={d} canConnect={external.canConnect} settingsPath={overview?.canManage ? '/panel/yapay-zeka?sekme=ayarlar' : undefined}
          supportPath={can(access, 'SUPPORT_CREATE') ? `/panel/destek?${new URLSearchParams({ yeni: '1', sayfa: '/panel/yapay-zeka?sekme=baglantilar', konu: t('Dış asistan bağlama') })}` : undefined} />
      )}

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Önce okur, yazmayı siz açarsınız')}>
            <Typography variant="body2" color="text.secondary">
              {t('Bağlantı yalnız okuyarak başlar. Yazmayı açarsanız asistan fatura, tahsilat ve vardiyayı yalnız taslak olarak yazar; cari kart, stok ve reçete önerileri sizin onayınızı bekler. Hiçbir şeyi silemez ya da kesinleştiremez.')}
            </Typography>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Sizin yetkinizle')}>
            <Typography variant="body2" color="text.secondary">
              {t('Asistan, anahtarı oluşturan kişinin görebildiğinden fazlasını göremez. Yetkiniz değişirse bağlantı da değişir; hesaptan çıkarsanız çalışmaz.')}
            </Typography>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Anahtarı paylaşmayın')}>
            <Typography variant="body2" color="text.secondary">
              {t('Anahtar bir parola gibidir ve en çok {n} gün geçerlidir. Okunan veri bağlandığınız asistanın sağlayıcısına gider; kullanmadığınız bağlantıyı iptal edin.', { n: d.maxDays })}
            </Typography>
          </SectionCard>
        </Grid>
      </Grid>

      <SectionCard
        title={t('Bağlı asistanlar')}
        subtitle={t('{n} etkin bağlantı (en çok {enCok}).', { n: d.totals.active, enCok: d.maxActive })}
        action={external && !external.canConnect ? undefined :
          <Button variant="contained" onClick={() => setCreating(true)} disabled={locked || !d.connectionsEnabled || d.totals.active >= d.maxActive}>
            {t('Asistan bağla')}
          </Button>
        }
      >
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
          <FormControlLabel control={<Switch checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Arşivdekiler')} />
          {d.canManage && <FormControlLabel control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />} label={t('Hesaptaki herkesin bağlantıları')} />}
          {!archived && inactive > 0 && (
            <Button size="small" disabled={locked} onClick={() => setConfirm({ kind: 'archiveInactive' })}>
              {t('İptal ve süresi dolanları arşivle (')}{inactive})
            </Button>
          )}
        </Stack>
        <ErrorAlert error={act.error ?? toggle.error} />
        {ending.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <Stack spacing={1} alignItems="flex-start">
              {ending.map((c) => (
                <Box key={c.id}>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {c.status === 'EXPIRED' ? t('"{ad}" bağlantısının süresi doldu; asistan artık veri okuyamıyor.', { ad: c.name }) : t('"{ad}" bağlantısının süresi {tarih} tarihinde doluyor.', { ad: c.name, tarih: fmtDateTime(c.expiresAt) })}
                    {c.clientKind === 'OAUTH' && ` ${t('Asistanın kendi uygulamasında bağlayıcıyı yeniden onaylayın.')}`}
                  </Typography>
                  {c.clientKind !== 'OAUTH' && <Button size="small" variant="outlined" color="inherit" disabled={!canCreate} aria-label={t('{ad} için yeniden bağla', { ad: c.name })} sx={{ mt: 0.5, minHeight: 44 }} onClick={() => setAgain(c)}>{t('Yeniden bağla')}</Button>}
                </Box>
              ))}
            </Stack>
          </Alert>
        )}
        {d.items.length === 0 ? (
          <EmptyState title={archived ? t('Arşivde bağlantı yok') : t('Henüz bağlı asistan yok')} text={archived ? undefined : t('ChatGPT ya da Claude gibi bir asistanı bağlamak için anahtar oluşturun.')} />
        ) : (
          <TableContainer>
            <Table size="small" aria-label={t('Bağlı asistanlar')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Ad')}</TableCell>
                  {all && <TableCell>{t('Kişi')}</TableCell>}
                  <TableCell>{t('Durum')}</TableCell>
                  <TableCell>{t('Veri grupları')}</TableCell>
                  <TableCell>{t('Yazma')}</TableCell>
                  <TableCell>{t('Son kullanım')}</TableCell>
                  <TableCell align="right">{t('Çağrı|api')}</TableCell>
                  <TableCell>{t('Bitiş')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {d.items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {c.name}
                      </Typography>
                      {c.clientKind === 'OAUTH' ? (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {t('Onay ekranıyla bağlandı')}{c.oauthRedirectHost ? ` · ${c.oauthRedirectHost}` : ''}
                          {c.oauthPending ? t(' · tamamlanmadı') : ''}
                        </Typography>
                      ) : (
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {c.prefix}…
                        </Typography>
                      )}
                      {external && (
                        <>
                          <Typography variant="caption" color="text.secondary" display="block">
                            {t('Bağlandı: {tarih}', { tarih: fmtDate(c.createdAt) })}{c.approvedBy ? ` · ${t('Onaylayan: {kisi}', { kisi: c.approvedBy.name })}` : ''}
                          </Typography>
                          {!c.archivedAt && <Button size="small" disabled={locked} sx={{ px: 0, minWidth: 0 }} aria-label={t('{ad} adını değiştir', { ad: c.name })} onClick={() => setRenaming(c)}>{t('Adını değiştir')}</Button>}
                        </>
                      )}
                    </TableCell>
                    {all && <TableCell>{c.personName}</TableCell>}
                    <TableCell>
                      <StatusBadge status={STATUS_TONE[c.status]} label={t(STATUS_LABEL[c.status])} />
                    </TableCell>
                    <TableCell>{c.allCategories === false || c.categories.length ? c.categories.map((k) => t(CATEGORY_LABEL[k])).join(', ') + (c.readTools?.length ? ' ' + t('({n} rapor seçili)', { n: c.readTools.length }) : '') || '–' : t('Hepsi')}</TableCell>
                    <TableCell>
                      {external ? (
                        <Stack alignItems="flex-start">
                          <Typography variant="body2">{c.writeEnabled ? t('{n} işlem açık', { n: c.writeTools?.length ?? 0 }) : t('Yalnız okuma')}</Typography>
                          {c.status === 'ACTIVE' && (external.canConnect || c.writeEnabled) && (
                            <Button size="small" sx={{ px: 0, minWidth: 0 }} aria-label={t('{ad} yazma izinleri', { ad: c.name })} disabled={locked || toggle.isPending}
                              onClick={() => (external.canConnect ? setWriting({ c }) : toggle.mutate({ id: c.id, enabled: false }))}>
                              {external.canConnect ? t('Değiştir') : t('Yazmayı kapat')}
                            </Button>
                          )}
                        </Stack>
                      ) : (
                      <FormControlLabel
                        sx={{ m: 0 }}
                        control={
                          <Switch
                            size="small"
                            checked={!!c.writeEnabled}
                            disabled={locked || c.status !== 'ACTIVE' || toggle.isPending}
                            onChange={(e) => (e.target.checked ? setConfirmWrite(c) : toggle.mutate({ id: c.id, enabled: false }))}
                            slotProps={{ input: { 'aria-label': t('{ad} yazma izni', { ad: c.name }) } }}
                          />
                        }
                        label={c.writeEnabled ? t('Açık|anahtar') : t('Yalnız okuma')}
                      />
                      )}
                    </TableCell>
                    <TableCell>{c.lastUsedAt ? `${fmtDateTime(c.lastUsedAt)}${c.lastTool ? ` · ${c.lastTool}` : ''}` : t('Kullanılmadı')}</TableCell>
                    <TableCell align="right">{c.callCount}</TableCell>
                    <TableCell>{c.status === 'ACTIVE' ? t('{n} gün kaldı', { n: c.daysLeft }) : fmtDateTime(c.revokedAt ?? c.expiresAt)}</TableCell>
                    <TableCell align="right">
                      {c.status === 'ACTIVE' ? (
                        <Button size="small" color="error" disabled={locked} onClick={() => setConfirm({ kind: 'revoke', c })}>
                          {t('İptal et')}
                        </Button>
                      ) : (
                        !c.archivedAt && (
                          <Button size="small" disabled={locked} onClick={() => setConfirm({ kind: 'archive', c })}>
                            {t('Arşivle')}
                          </Button>
                        )
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>

      {external && !archived && d.changes && <AssistantChanges changes={d.changes} connections={d.items} onOpen={locked || !external.canConnect || !d.connectionsEnabled ? undefined : (c, add) => setWriting({ c, add })} />}

      <AiWriteLog />

      {external ? <AiCallLog connections={d.items} all={all && d.canManage} /> :
      <SectionCard title={t('Son erişimler')} subtitle={t('Bağlı asistanların son 30 çağrısı.')}>
        {d.recentCalls.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {t('Henüz erişim yok.')}
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label={t('Son erişimler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Zaman')}</TableCell>
                  <TableCell>{t('Bağlantı|bağlanma')}</TableCell>
                  <TableCell>{t('İstek')}</TableCell>
                  <TableCell>{t('Sonuç')}</TableCell>
                  <TableCell align="right">{t('Süre')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {d.recentCalls.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                    <TableCell>
                      {r.connectionName}
                      {all ? ` · ${r.personName}` : ''}
                    </TableCell>
                    <TableCell>{r.tool ?? r.method}</TableCell>
                    <TableCell>{r.ok ? <StatusBadge status="ahead" label={t('Başarılı')} /> : <StatusBadge status="critical" label={r.error ?? t('Hata')} />}</TableCell>
                    <TableCell align="right">{t('{n} ms', { n: fmtNumber(r.durationMs) })}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>}

      <GuideCards onStart={canCreate && external ? setGuide : undefined} />

      {examples.length > 0 && (
        <SectionCard title={t('Örnek sorular')} subtitle={t('Bağladıktan sonra asistana bunlar gibi sorabilirsiniz. Yanıt sizin yetkinizdeki veriden gelir.')}>
          <Grid container spacing={1.5}>
            {examples.map((p) => (
              <Grid key={p.key} size={{ xs: 12, md: 6 }}>
                <CopyField label={p.categoryLabel} value={p.question} />
              </Grid>
            ))}
          </Grid>
        </SectionCard>
      )}

      <SectionCard title={t('Gelişmiş')} subtitle={t('MCP destekleyen her istemci aynı bilgilerle bağlanır. Anahtar yerine kendi anahtarınızı yazın.')}>
        <Stack spacing={2}>
          <CopyField label={t('Sunucu adresi')} value={url} />
          <CopyField label={t('Yetkilendirme başlığı')} value="Authorization: Bearer ANAHTARINIZ" />
          <CopyField label={t('Claude Code komutu')} value={claudeCodeCommand(url, 'ANAHTARINIZ')} />
          <CopyField label={t('Claude Desktop yapılandırması')} value={desktopConfig(url, 'ANAHTARINIZ')} multiline />
        </Stack>
      </SectionCard>

      <ConfirmDialog
        open={!!confirmWrite}
        title={t('Bu bağlantıda yazma açılsın mı?')}
        text={t('"{baglanti}" bundan sonra sizin yetkinizle fatura ve tahsilat taslağı, vardiya taslağı yazabilir; cari kart, stok ve reçete önerileri onayınızı bekler. Her yazma "Son yazma işlemleri"nde görünür ve denetim kaydına geçer.', { baglanti: confirmWrite?.name ?? '' })}
        confirmLabel={t('Yazmayı aç')}
        busy={toggle.isPending}
        onConfirm={() => confirmWrite && toggle.mutate({ id: confirmWrite.id, enabled: true }, { onSuccess: () => setConfirmWrite(null) })}
        onClose={() => setConfirmWrite(null)}
      />
      <CreateDialog open={creating} onClose={() => setCreating(false)} maxDays={d.maxDays} writeTools={external?.writeTools} readTools={external?.readTools} />
      {guide && <ConnectGuideDialog guideKey={guide} question={examples.some((p) => p.category === 'SALES') ? t('Dünkü ciro ne kadardı?') : examples[0]?.question ?? t('Dünkü ciro ne kadardı?')} copyField={(label, value) => <CopyField label={label} value={value} />} onClose={() => setGuide(null)} />}
      {again && <CreateDialog open from={again} onClose={() => setAgain(null)} maxDays={d.maxDays} writeTools={external?.writeTools} readTools={external?.readTools} />}
      {renaming && <RenameDialog c={renaming} onClose={() => setRenaming(null)} />}
      {writing && external && <WriteToolsDialog c={writing.c} add={writing.add} tools={external.writeTools} onClose={() => setWriting(null)} />}
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.kind === 'revoke' ? t('Bağlantı iptal edilsin mi?') : confirm?.kind === 'archive' ? t('Bağlantı arşivlensin mi?') : t('Etkin olmayan bağlantılar arşivlensin mi?')}
        text={
          confirm?.kind === 'revoke'
            ? t('"{ad}" anahtarı hemen çalışmaz olur. Asistanınızı yeniden bağlamak için yeni anahtar gerekir.', { ad: confirm.c?.name ?? '' })
            : confirm?.kind === 'archive'
              ? t('"{ad}" listeden kalkar, arşivde görünmeye devam eder.', { ad: confirm.c?.name ?? '' })
              : t('{n} iptal edilmiş ya da süresi dolmuş bağlantı arşive taşınır.', { n: inactive })
        }
        confirmLabel={confirm?.kind === 'revoke' ? t('İptal et') : t('Arşivle')}
        danger={confirm?.kind === 'revoke'}
        busy={act.isPending}
        onConfirm={() => confirm && act.mutate({ kind: confirm.kind, id: confirm.c?.id }, { onSuccess: () => setConfirm(null) })}
        onClose={() => setConfirm(null)}
      />
    </Stack>
  );
}
