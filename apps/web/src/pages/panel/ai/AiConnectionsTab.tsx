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
  CATEGORY_LABEL,
  claudeCodeCommand,
  desktopConfig,
  mcpServerUrl,
  useConnections,
} from '../../../lib/ai';
import { fmtDateTime } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { AiWriteLog } from './AiWriteLog';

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
      <Tooltip title={copied ? 'Kopyalandı' : 'Kopyala'}>
        <IconButton aria-label={`${label} kopyala`} onClick={copy}>
          <ContentCopyIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}

function CreateDialog({ open, onClose, maxDays }: { open: boolean; onClose(): void; maxDays: number }) {
  const [name, setName] = useState('');
  const [days, setDays] = useState(30);
  const [cats, setCats] = useState<AiCategory[]>([]);
  const [created, setCreated] = useState<{ token: string; connection: AiConnection } | null>(null);
  const create = useAccountMutation((api, body: object) => api.post<{ token: string; connection: AiConnection }>('/ai/connections', body), AI_INVALIDATE);
  const close = () => {
    setName('');
    setDays(30);
    setCats([]);
    setCreated(null);
    create.reset();
    onClose();
  };
  const url = mcpServerUrl();
  return (
    <Dialog open={open} onClose={created ? undefined : close} maxWidth="sm" fullWidth>
      <DialogTitle>{created ? 'Bağlantı anahtarı hazır' : 'Asistan bağla'}</DialogTitle>
      <DialogContent>
        {created ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Alert severity="warning">Bu anahtar yalnızca şimdi gösterilir. Kopyalayıp asistanınıza girin; kaybederseniz bağlantıyı iptal edip yenisini oluşturun.</Alert>
            <CopyField label="Bağlantı anahtarı" value={created.token} />
            <CopyField label="Sunucu adresi" value={url} />
            <CopyField label="Yetkilendirme başlığı" value={`Authorization: Bearer ${created.token}`} />
            <CopyField label="Claude Code komutu" value={claudeCodeCommand(url, created.token)} />
            <CopyField label="Claude Desktop yapılandırması" value={desktopConfig(url, created.token)} multiline />
            <Typography variant="body2" color="text.secondary">
              Geçerlilik: {fmtDateTime(created.connection.expiresAt)} tarihine kadar.
            </Typography>
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <ErrorAlert error={create.error} />
            <TextField label="Bağlantı adı" placeholder="Ör. Telefondaki ChatGPT" value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} autoFocus required />
            <TextField select label="Geçerlilik" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 30, 60, 90].filter((d) => d <= maxDays).map((d) => (
                <MenuItem key={d} value={d}>
                  {d} gün
                </MenuItem>
              ))}
            </TextField>
            <Box>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                Erişilebilecek veri grupları
              </Typography>
              <FormGroup row>
                {(Object.keys(CATEGORY_LABEL) as AiCategory[]).map((c) => (
                  <FormControlLabel
                    key={c}
                    control={<Checkbox checked={cats.includes(c)} onChange={(e) => setCats(e.target.checked ? [...cats, c] : cats.filter((x) => x !== c))} />}
                    label={CATEGORY_LABEL[c]}
                  />
                ))}
              </FormGroup>
              <Typography variant="caption" color="text.secondary">
                Hiçbiri seçilmezse bütün gruplar açılır. Her durumda asistan yalnızca sizin yetkinizdeki veriyi okur. Yazma, bağlantı oluştuktan sonra listeden ayrıca açılır.
              </Typography>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {created ? (
          <Button variant="contained" onClick={close}>
            Tamam, anahtarı kopyaladım
          </Button>
        ) : (
          <>
            <Button onClick={close}>Vazgeç</Button>
            <Button
              variant="contained"
              disabled={!name.trim() || create.isPending}
              onClick={() => create.mutate({ name: name.trim(), days, ...(cats.length ? { categories: cats } : {}) }, { onSuccess: (r) => setCreated(r) })}
            >
              Anahtar oluştur
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

const GUIDES = [
  {
    title: 'ChatGPT',
    steps: [
      'ChatGPT ayarlarında bağlayıcılar (connectors) bölümünü açın ve özel bağlayıcı ekleyin.',
      'Sunucu adresi olarak aşağıdaki gelişmiş bölümdeki adresi girin; kimlik doğrulamada OAuth seçin.',
      'Açılan İşletme Kontrol onay ekranında veri gruplarını, yazma iznini ve süreyi seçip onaylayın. Anahtar kopyalamanız gerekmez.',
      'Sohbette "dünkü ciro ne kadardı?" gibi sorun; yanıt sizin yetkinizdeki veriden gelir.',
    ],
  },
  {
    title: 'Claude',
    steps: [
      'Claude uygulamasında özel bağlayıcı olarak sunucu adresini ekleyin; onay ekranı açılır.',
      'Claude Code kullanıyorsanız gelişmiş bölümdeki tek satırlık komutu terminalde çalıştırın.',
      'Claude Desktop için yapılandırma dosyasına gelişmiş bölümdeki JSON parçasını ekleyin.',
      'Uygulamayı yeniden başlatın; araç listesinde "isletmekontrol" görünür.',
      'Sorularınızda işletme verisi gerektiğinde Claude bu araçları kendisi çağırır.',
    ],
  },
];

export function AiConnectionsTab() {
  const [archived, setArchived] = useState(false);
  const [all, setAll] = useState(false);
  const list = useConnections({ all, archived });
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'revoke' | 'archive' | 'archiveInactive'; c?: AiConnection } | null>(null);
  const act = useAccountMutation((api, v: { kind: 'revoke' | 'archive' | 'archiveInactive'; id?: string }) => {
    if (v.kind === 'archiveInactive') return api.post(`/ai/connections/archive-inactive${all ? '?all=true' : ''}`);
    return api.post(`/ai/connections/${v.id}/${v.kind}`);
  }, AI_INVALIDATE);
  const [confirmWrite, setConfirmWrite] = useState<AiConnection | null>(null);
  const toggle = useAccountMutation((api, v: { id: string; enabled: boolean }) => api.put(`/ai/connections/${v.id}/write`, { enabled: v.enabled }), AI_INVALIDATE);

  if (list.isPending) return <Loading rows={4} />;
  if (list.error) return <ErrorAlert error={list.error} onRetry={() => list.refetch()} />;
  const d = list.data!;
  const url = mcpServerUrl();
  const inactive = d.totals.revoked + d.totals.expired;

  return (
    <Stack spacing={3}>
      {!d.connectionsEnabled && <Alert severity="info">Dış asistan bağlantısı yapay zekâ ayarlarında kapalı. Var olan bağlantılar şu an çalışmaz.</Alert>}

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title="Önce okur, yazmayı siz açarsınız">
            <Typography variant="body2" color="text.secondary">
              Bağlantı yalnız okuyarak başlar. Yazmayı açarsanız asistan fatura, tahsilat ve vardiyayı yalnız taslak olarak yazar; cari kart önerisi sizin onayınızı bekler. Hiçbir şeyi silemez ya da kesinleştiremez.
            </Typography>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title="Sizin yetkinizle">
            <Typography variant="body2" color="text.secondary">
              Asistan, anahtarı oluşturan kişinin görebildiğinden fazlasını göremez. Yetkiniz değişirse bağlantı da değişir; hesaptan çıkarsanız çalışmaz.
            </Typography>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title="Anahtarı paylaşmayın">
            <Typography variant="body2" color="text.secondary">
              Anahtar bir parola gibidir ve en çok {d.maxDays} gün geçerlidir. Okunan veri bağlandığınız asistanın sağlayıcısına gider; kullanmadığınız bağlantıyı iptal edin.
            </Typography>
          </SectionCard>
        </Grid>
      </Grid>

      <SectionCard
        title="Bağlı asistanlar"
        subtitle={`${d.totals.active} etkin bağlantı (en çok ${d.maxActive}).`}
        action={
          <Button variant="contained" onClick={() => setCreating(true)} disabled={!d.connectionsEnabled || d.totals.active >= d.maxActive}>
            Asistan bağla
          </Button>
        }
      >
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
          <FormControlLabel control={<Switch checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label="Arşivdekiler" />
          {d.canManage && <FormControlLabel control={<Switch checked={all} onChange={(e) => setAll(e.target.checked)} />} label="Hesaptaki herkesin bağlantıları" />}
          {!archived && inactive > 0 && (
            <Button size="small" onClick={() => setConfirm({ kind: 'archiveInactive' })}>
              İptal ve süresi dolanları arşivle ({inactive})
            </Button>
          )}
        </Stack>
        <ErrorAlert error={act.error ?? toggle.error} />
        {d.items.length === 0 ? (
          <EmptyState title={archived ? 'Arşivde bağlantı yok' : 'Henüz bağlı asistan yok'} text={archived ? undefined : 'ChatGPT ya da Claude gibi bir asistanı bağlamak için anahtar oluşturun.'} />
        ) : (
          <TableContainer>
            <Table size="small" aria-label="Bağlı asistanlar">
              <TableHead>
                <TableRow>
                  <TableCell>Ad</TableCell>
                  {all && <TableCell>Kişi</TableCell>}
                  <TableCell>Durum</TableCell>
                  <TableCell>Veri grupları</TableCell>
                  <TableCell>Yazma</TableCell>
                  <TableCell>Son kullanım</TableCell>
                  <TableCell align="right">Çağrı</TableCell>
                  <TableCell>Bitiş</TableCell>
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
                          Onay ekranıyla bağlandı{c.oauthRedirectHost ? ` · ${c.oauthRedirectHost}` : ''}
                          {c.oauthPending ? ' · tamamlanmadı' : ''}
                        </Typography>
                      ) : (
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                          {c.prefix}…
                        </Typography>
                      )}
                    </TableCell>
                    {all && <TableCell>{c.personName}</TableCell>}
                    <TableCell>
                      <StatusBadge status={STATUS_TONE[c.status]} label={c.statusLabel} />
                    </TableCell>
                    <TableCell>{c.categories.length ? c.categories.map((k) => CATEGORY_LABEL[k]).join(', ') : 'Hepsi'}</TableCell>
                    <TableCell>
                      <FormControlLabel
                        sx={{ m: 0 }}
                        control={
                          <Switch
                            size="small"
                            checked={!!c.writeEnabled}
                            disabled={c.status !== 'ACTIVE' || toggle.isPending}
                            onChange={(e) => (e.target.checked ? setConfirmWrite(c) : toggle.mutate({ id: c.id, enabled: false }))}
                            slotProps={{ input: { 'aria-label': `${c.name} yazma izni` } }}
                          />
                        }
                        label={c.writeEnabled ? 'Açık' : 'Yalnız okuma'}
                      />
                    </TableCell>
                    <TableCell>{c.lastUsedAt ? `${fmtDateTime(c.lastUsedAt)}${c.lastTool ? ` · ${c.lastTool}` : ''}` : 'Kullanılmadı'}</TableCell>
                    <TableCell align="right">{c.callCount}</TableCell>
                    <TableCell>{c.status === 'ACTIVE' ? `${c.daysLeft} gün kaldı` : fmtDateTime(c.revokedAt ?? c.expiresAt)}</TableCell>
                    <TableCell align="right">
                      {c.status === 'ACTIVE' ? (
                        <Button size="small" color="error" onClick={() => setConfirm({ kind: 'revoke', c })}>
                          İptal et
                        </Button>
                      ) : (
                        !c.archivedAt && (
                          <Button size="small" onClick={() => setConfirm({ kind: 'archive', c })}>
                            Arşivle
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

      <AiWriteLog />

      <SectionCard title="Son erişimler" subtitle="Bağlı asistanların son 30 çağrısı.">
        {d.recentCalls.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Henüz erişim yok.
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small" aria-label="Son erişimler">
              <TableHead>
                <TableRow>
                  <TableCell>Zaman</TableCell>
                  <TableCell>Bağlantı</TableCell>
                  <TableCell>İstek</TableCell>
                  <TableCell>Sonuç</TableCell>
                  <TableCell align="right">Süre</TableCell>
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
                    <TableCell>{r.ok ? <StatusBadge status="ahead" label="Başarılı" /> : <StatusBadge status="critical" label={r.error ?? 'Hata'} />}</TableCell>
                    <TableCell align="right">{r.durationMs} ms</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>

      <Grid container spacing={2}>
        {GUIDES.map((g) => (
          <Grid key={g.title} size={{ xs: 12, md: 6 }}>
            <SectionCard title={`${g.title} ile bağlama`}>
              <Box component="ol" sx={{ pl: 2.5, m: 0 }}>
                {g.steps.map((s) => (
                  <Typography key={s} component="li" variant="body2" sx={{ mb: 0.75 }}>
                    {s}
                  </Typography>
                ))}
              </Box>
            </SectionCard>
          </Grid>
        ))}
      </Grid>

      <SectionCard title="Gelişmiş" subtitle="MCP destekleyen her istemci aynı bilgilerle bağlanır. Anahtar yerine kendi anahtarınızı yazın.">
        <Stack spacing={2}>
          <CopyField label="Sunucu adresi" value={url} />
          <CopyField label="Yetkilendirme başlığı" value="Authorization: Bearer ANAHTARINIZ" />
          <CopyField label="Claude Code komutu" value={claudeCodeCommand(url, 'ANAHTARINIZ')} />
          <CopyField label="Claude Desktop yapılandırması" value={desktopConfig(url, 'ANAHTARINIZ')} multiline />
        </Stack>
      </SectionCard>

      <ConfirmDialog
        open={!!confirmWrite}
        title="Bu bağlantıda yazma açılsın mı?"
        text={`"${confirmWrite?.name ?? ''}" bundan sonra sizin yetkinizle fatura ve tahsilat taslağı, vardiya taslağı yazabilir; cari kart açma ve güncelleme önerileri onayınızı bekler. Her yazma "Son yazma işlemleri"nde görünür ve denetim kaydına geçer.`}
        confirmLabel="Yazmayı aç"
        busy={toggle.isPending}
        onConfirm={() => confirmWrite && toggle.mutate({ id: confirmWrite.id, enabled: true }, { onSuccess: () => setConfirmWrite(null) })}
        onClose={() => setConfirmWrite(null)}
      />
      <CreateDialog open={creating} onClose={() => setCreating(false)} maxDays={d.maxDays} />
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.kind === 'revoke' ? 'Bağlantı iptal edilsin mi?' : confirm?.kind === 'archive' ? 'Bağlantı arşivlensin mi?' : 'Etkin olmayan bağlantılar arşivlensin mi?'}
        text={
          confirm?.kind === 'revoke'
            ? `"${confirm.c?.name}" anahtarı hemen çalışmaz olur. Asistanınızı yeniden bağlamak için yeni anahtar gerekir.`
            : confirm?.kind === 'archive'
              ? `"${confirm.c?.name}" listeden kalkar, arşivde görünmeye devam eder.`
              : `${inactive} iptal edilmiş ya da süresi dolmuş bağlantı arşive taşınır.`
        }
        confirmLabel={confirm?.kind === 'revoke' ? 'İptal et' : 'Arşivle'}
        danger={confirm?.kind === 'revoke'}
        busy={act.isPending}
        onConfirm={() => confirm && act.mutate({ kind: confirm.kind, id: confirm.c?.id }, { onSuccess: () => setConfirm(null) })}
        onClose={() => setConfirm(null)}
      />
    </Stack>
  );
}
