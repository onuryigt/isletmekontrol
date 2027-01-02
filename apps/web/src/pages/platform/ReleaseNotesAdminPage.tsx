/**
 * Platform paneli > Yenilikler (51. aşama): sürüm notlarını yazma ve
 * yayınlama. Destek rolü taslak yazar ve düzenler; yayınlama, yayından
 * kaldırma, arşivleme ve silme yöneticinindir. Uyumsuz API değişikliği
 * yayınlanınca hesap sahiplerine yürürlük tarihiyle birlikte önceden
 * bildirim gider (bir kez).
 */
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
  Grid,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge, type Status } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import type { BannerTone } from '../../lib/releaseNotes';
import { MODULE_LABEL, type ModuleKey } from '../../lib/modules';
import { useSession } from '../../lib/session';
import { usePlatform, usePlatformMe } from './platformApi';

type NoteState = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';

interface AdminNote {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  kind: 'NEW' | 'IMPROVEMENT' | 'FIX';
  kindLabel: string;
  scope: 'PANEL' | 'API';
  scopeLabel: string;
  relatedPath: string | null;
  moduleKey: string | null;
  permission: string | null;
  breaking: boolean;
  effectiveAt: string | null;
  publishedAt: string | null;
  notifiedAt: string | null;
  notify: boolean;
  banner?: BannerTone | null;
  bannerUntil?: string | null;
  homeUntil?: string | null;
  /** Eski sunucuda alan yok; kapak bölümü o zaman çizilmez. */
  coverUrl?: string | null;
  createdByName: string | null;
  archivedAt: string | null;
  updatedAt: string;
  state: NoteState;
}

interface AdminList {
  items: AdminNote[];
  totals: Record<NoteState, number>;
}

const STATE_LABEL: Record<NoteState, string> = { DRAFT: 'Taslak', SCHEDULED: 'Zamanlandı', PUBLISHED: 'Yayında', ARCHIVED: 'Arşivde' };
const STATE_TONE: Record<NoteState, Status> = { DRAFT: 'ontrack', SCHEDULED: 'info', PUBLISHED: 'ahead', ARCHIVED: 'locked' };

interface Draft {
  title: string;
  summary: string;
  body: string;
  kind: AdminNote['kind'];
  scope: AdminNote['scope'];
  slug: string;
  relatedPath: string;
  moduleKey: string;
  permission: string;
  breaking: boolean;
  effectiveAt: string;
  notify: boolean;
  banner: BannerTone | '';
  bannerUntil: string;
  homeUntil: string;
}

/** Bandın görünümü; sırası hafiften önemliye. */
const BANNER_LABEL: Record<BannerTone, string> = { INFO: 'Bilgi', SUCCESS: 'İyi haber', WARNING: 'Uyarı', ERROR: 'Önemli' };

/** Sunucudaki an, tarih-saat kutusunun beklediği yerel yazımla. */
function localInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const EMPTY: Draft = { title: '', summary: '', body: '', kind: 'NEW', scope: 'PANEL', slug: '', relatedPath: '', moduleKey: '', permission: '', breaking: false, effectiveAt: '', notify: false, banner: '', bannerUntil: '', homeUntil: '' };

function draftOf(n: AdminNote): Draft {
  return {
    title: n.title,
    summary: n.summary,
    body: n.body,
    kind: n.kind,
    scope: n.scope,
    slug: n.slug,
    relatedPath: n.relatedPath ?? '',
    moduleKey: n.moduleKey ?? '',
    permission: n.permission ?? '',
    breaking: n.breaking,
    effectiveAt: n.effectiveAt ? n.effectiveAt.slice(0, 10) : '',
    notify: n.notify,
    banner: n.banner ?? '',
    bannerUntil: localInput(n.bannerUntil),
    homeUntil: localInput(n.homeUntil),
  };
}

/** Yönetici oturumu başlığıyla istek (platformApi yalnızca GET ve POST veriyor). */
function usePlatformCall() {
  const { api } = useSession();
  const p = usePlatform();
  const headers: Record<string, string> = p.session ? { 'X-Platform-Session': p.session.token } : {};
  const init = { account: false, headers };
  return async <T,>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> => {
    try {
      if (body instanceof FormData) return await api.upload<T>(path, body, init);
      if (method === 'GET') return await api.get<T>(path, init);
      if (method === 'POST') return await api.post<T>(path, body ?? {}, init);
      if (method === 'PUT') return await api.put<T>(path, body, init);
      if (method === 'PATCH') return await api.patch<T>(path, body ?? {}, init);
      return await api.delete<T>(path, undefined, init);
    } catch (e) {
      // Yönetici oturumu düştü: kod ekranına dön.
      if (e instanceof ApiError && e.code === 'PLATFORM_SESSION_REQUIRED') p.setSession(null);
      throw e;
    }
  };
}

function NoteDialog({ note, onClose }: { note: AdminNote | null; onClose(): void }) {
  const call = usePlatformCall();
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(note ? draftOf(note) : EMPTY);
  const published = !!note?.publishedAt;
  const [file, setFile] = useState<File | null>(null);
  const [dropCover, setDropCover] = useState(false);
  // Kapak yüklenemezse yeniden kaydetmek ikinci not açmasın.
  const saved = useRef(note?.id);
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        title: d.title,
        summary: d.summary,
        body: d.body,
        kind: d.kind,
        scope: d.scope,
        slug: d.slug || undefined,
        relatedPath: d.relatedPath || null,
        moduleKey: d.moduleKey || null,
        permission: d.permission || null,
        breaking: d.breaking,
        effectiveAt: d.breaking && d.effectiveAt ? d.effectiveAt : null,
        notify: d.notify,
        banner: d.banner || null,
        bannerUntil: d.banner && d.bannerUntil ? new Date(d.bannerUntil).toISOString() : null,
        homeUntil: d.homeUntil ? new Date(d.homeUntil).toISOString() : null,
      };
      const n = saved.current ? await call<AdminNote>('PUT', `/platform/release-notes/${saved.current}`, body) : await call<AdminNote>('POST', '/platform/release-notes', body);
      saved.current = n.id;
      if (file) {
        const form = new FormData();
        form.append('file', file);
        await call('POST', `/platform/release-notes/${n.id}/cover`, form);
      } else if (dropCover) await call('DELETE', `/platform/release-notes/${n.id}/cover`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['platform', 'release-notes'] });
      onClose();
    },
  });
  const field = <K extends keyof Draft>(k: K) => (v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{note ? 'Yeniliği düzenle' : 'Yeni yenilik notu'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Grid container spacing={2} sx={{ mt: 0.5 }}>
          <Grid size={{ xs: 12, md: 8 }}>
            <TextField label="Başlık" fullWidth required value={d.title} onChange={(e) => field('title')(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField select label="Tür" fullWidth value={d.kind} onChange={(e) => field('kind')(e.target.value as Draft['kind'])}>
              <MenuItem value="NEW">Yeni</MenuItem>
              <MenuItem value="IMPROVEMENT">İyileştirme</MenuItem>
              <MenuItem value="FIX">Düzeltme</MenuItem>
            </TextField>
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField select label="Kapsam" fullWidth value={d.scope} onChange={(e) => field('scope')(e.target.value as Draft['scope'])}>
              <MenuItem value="PANEL">Panel</MenuItem>
              <MenuItem value="API">API</MenuItem>
            </TextField>
          </Grid>
          <Grid size={{ xs: 12 }}>
            <TextField label="Özet" fullWidth required value={d.summary} onChange={(e) => field('summary')(e.target.value)} helperText="Listede ve bildirimde görünen tek cümle." slotProps={{ htmlInput: { maxLength: 300 } }} />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <TextField
              label="Metin"
              fullWidth
              required
              multiline
              minRows={6}
              value={d.body}
              onChange={(e) => field('body')(e.target.value)}
              helperText='Boş satır paragrafı ayırır; "- " ile başlayan satırlar madde olur.'
              slotProps={{ htmlInput: { maxLength: 10000 } }}
            />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField label="Adres parçası" fullWidth value={d.slug} disabled={published} onChange={(e) => field('slug')(e.target.value)} helperText={published ? 'Yayımlanmış notun adresi değişmez.' : 'Boş bırakılırsa başlıktan üretilir.'} />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField label="İlgili sayfa (Dene)" fullWidth value={d.relatedPath} onChange={(e) => field('relatedPath')(e.target.value)} placeholder="/panel/..." />
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField select label="Modül" fullWidth value={d.moduleKey} onChange={(e) => field('moduleKey')(e.target.value)}>
              <MenuItem value="">Genel</MenuItem>
              {(Object.keys(MODULE_LABEL) as ModuleKey[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {MODULE_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField label="Gereken izin" fullWidth value={d.permission} onChange={(e) => field('permission')(e.target.value.toUpperCase())} helperText="Dene bağlantısı yalnız bu izni olana görünür." />
          </Grid>
          <Grid size={{ xs: 12, md: 8 }}>
            <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap">
              <FormControlLabel control={<Checkbox checked={d.notify} onChange={(_, v) => field('notify')(v)} />} label="Yayınlanınca bildirim gönder" />
              <FormControlLabel control={<Checkbox checked={d.breaking} onChange={(_, v) => field('breaking')(v)} />} label="Uyumsuz API değişikliği" />
              {d.breaking && (
                <TextField type="date" label="Yürürlük tarihi" required value={d.effectiveAt} onChange={(e) => field('effectiveAt')(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              )}
            </Stack>
          </Grid>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField select label="Üstte duyuru bandı" fullWidth value={d.banner || 'YOK'} onChange={(e) => field('banner')(e.target.value === 'YOK' ? '' : (e.target.value as BannerTone))}>
              <MenuItem value="YOK">Gösterme</MenuItem>
              {(Object.keys(BANNER_LABEL) as BannerTone[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {BANNER_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          {d.banner && (
            <Grid size={{ xs: 12, md: 8 }}>
              <TextField
                type="datetime-local"
                label="Bandın bitişi"
                required
                fullWidth
                value={d.bannerUntil}
                onChange={(e) => field('bannerUntil')(e.target.value)}
                helperText="Yayınlanınca bütün müşterilerin panelinde başlık ve özet görünür. Kişi kapatınca ya da bu anda kalkar."
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
          )}
          <Grid size={{ xs: 12 }}>
            <TextField
              type="datetime-local"
              label="Ana sayfada şu ana kadar göster"
              fullWidth
              value={d.homeUntil}
              onChange={(e) => field('homeUntil')(e.target.value)}
              helperText="Başlık, özet ve metin panelin ana sayfasında bu ana kadar durur; kişi kapatamaz. Boş bırakılırsa ana sayfaya çıkmaz."
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap">
              {note?.coverUrl && !file && !dropCover && <Box component="img" src={note.coverUrl} alt="Şimdiki kapak" sx={{ width: 160, borderRadius: 1 }} />}
              <Button component="label" variant="outlined">
                {note?.coverUrl ? 'Kapağı değiştir' : 'Kapak görseli ekle'}
                <Box component="input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Kapak görseli seç" sx={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => { setFile(e.target.files?.[0] ?? null); setDropCover(false); }} />
              </Button>
              {file && <Typography variant="body2">{file.name}</Typography>}
              {(file || (note?.coverUrl && !dropCover)) && <Button color="error" onClick={() => (file ? setFile(null) : setDropCover(true))}>Kapağı kaldır</Button>}
              <Typography variant="caption" color="text.secondary">Listede, notun içinde ve ana sayfada görünür. PNG, JPEG ya da WebP, en çok 10 MB.</Typography>
            </Stack>
          </Grid>
          {d.breaking && (
            <Grid size={{ xs: 12 }}>
              <Alert severity="warning">Yayınlanınca hesap sahiplerine e-posta ve bildirimle yürürlük tarihi duyurulur. Bildirim gittikten sonra tarih öne çekilemez.</Alert>
            </Grid>
          )}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending || !d.title.trim() || !d.summary.trim() || !d.body.trim() || (d.breaking && !d.effectiveAt) || (!!d.banner && !d.bannerUntil)} onClick={() => save.mutate()}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PublishDialog({ note, onClose }: { note: AdminNote; onClose(): void }) {
  const call = usePlatformCall();
  const qc = useQueryClient();
  const [at, setAt] = useState('');
  const publish = useMutation({
    mutationFn: () => call<AdminNote & { notifiedAccounts: number }>('POST', `/platform/release-notes/${note.id}/publish`, at ? { at: new Date(at).toISOString() } : {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform', 'release-notes'] }),
  });
  return (
    <Dialog open onClose={publish.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Yayınla: {note.title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={publish.error} />
        {publish.data ? (
          <Alert severity="success">
            Yayınlandı.{publish.data.notifiedAccounts ? ` ${publish.data.notifiedAccounts} hesaba bildirim gönderildi.` : ''}
          </Alert>
        ) : (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              Boş bırakırsanız hemen yayınlanır. İleri bir an seçerseniz not o ana kadar hesaplara görünmez.
              {note.breaking ? ' Uyumsuz değişiklik bildirimi yayın komutuyla hemen gönderilir.' : note.notify ? ' Bildirim yalnız hemen yayında gönderilir.' : ''}
            </Typography>
            <TextField type="datetime-local" label="Yayın anı" fullWidth value={at} onChange={(e) => setAt(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={publish.isPending}>{publish.data ? 'Kapat' : 'Vazgeç'}</Button>
        {!publish.data && (
          <Button variant="contained" disabled={publish.isPending} onClick={() => publish.mutate()}>
            Yayınla
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function PlatformReleaseNotesPage() {
  const p = usePlatform();
  const me = usePlatformMe();
  const call = usePlatformCall();
  const qc = useQueryClient();
  const isAdmin = me.data?.isPlatformAdmin && me.data.role === 'ADMIN';
  const [state, setState] = useState<NoteState | ''>('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<AdminNote | null | 'new'>(null);
  const [publishing, setPublishing] = useState<AdminNote | null>(null);
  const [removing, setRemoving] = useState<AdminNote | null>(null);
  const list = useQuery({
    queryKey: ['platform', 'release-notes', state, q],
    queryFn: () => call<AdminList>('GET', `/platform/release-notes?${new URLSearchParams({ ...(state ? { state } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`),
    enabled: !!p.session,
  });
  const act = useMutation({
    mutationFn: ({ note, action }: { note: AdminNote; action: 'unpublish' | 'archive' | 'restore' | 'delete' }) =>
      action === 'unpublish'
        ? call('POST', `/platform/release-notes/${note.id}/unpublish`)
        : action === 'delete'
          ? call('DELETE', `/platform/release-notes/${note.id}`)
          : call('PATCH', `/platform/release-notes/${note.id}/${action}`, {}),
    onSuccess: () => {
      setRemoving(null);
      qc.invalidateQueries({ queryKey: ['platform', 'release-notes'] });
    },
  });
  const totals = list.data?.totals;

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" component="h1">
            Yenilikler
          </Typography>
          <Typography color="text.secondary">Hesaplara gösterilen sürüm notları. Yayınlanan not panelde "Yenilikler" sayfasında ve menüde "yeni" rozetiyle görünür.</Typography>
        </Box>
        <Button variant="contained" onClick={() => setEditing('new')}>
          Yeni not yaz
        </Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <Tabs value={state} onChange={(_, v: NoteState | '') => setState(v)} aria-label="Durum">
          <Tab value="" label="Hepsi" />
          {(Object.keys(STATE_LABEL) as NoteState[]).map((s) => (
            <Tab key={s} value={s} label={`${STATE_LABEL[s]}${totals ? ` (${totals[s]})` : ''}`} />
          ))}
        </Tabs>
        <TextField size="small" placeholder="Başlıkta ara" value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { 'aria-label': 'Notlarda ara' } }} />
      </Stack>
      <ErrorAlert error={list.error ?? act.error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Yenilik notları">
            <TableHead>
              <TableRow>
                <TableCell>Başlık</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Tür</TableCell>
                <TableCell>Yayın</TableCell>
                <TableCell align="right">İşlem</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(list.data?.items ?? []).map((n) => (
                <TableRow key={n.id} hover>
                  <TableCell>
                    <Typography sx={{ fontWeight: 500, fontSize: 14 }}>{n.title}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      /{n.slug}
                      {n.moduleKey ? ` · ${MODULE_LABEL[n.moduleKey as ModuleKey] ?? n.moduleKey}` : ''}
                      {n.breaking ? ` · uyumsuz, yürürlük ${n.effectiveAt}` : ''}
                      {n.notifiedAt ? ' · bildirim gitti' : ''}
                      {n.banner && n.bannerUntil ? ` · bant: ${BANNER_LABEL[n.banner]}, ${fmtDateTime(n.bannerUntil)} bitişli` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={STATE_TONE[n.state]} label={STATE_LABEL[n.state]} />
                  </TableCell>
                  <TableCell>
                    {n.kindLabel} · {n.scopeLabel}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{n.publishedAt ? fmtDateTime(n.publishedAt) : '–'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" onClick={() => setEditing(n)}>
                      Düzenle
                    </Button>
                    {isAdmin && (n.state === 'DRAFT' || n.state === 'SCHEDULED') && (
                      <Button size="small" onClick={() => setPublishing(n)}>
                        {n.state === 'DRAFT' ? 'Yayınla' : 'Yayın anını değiştir'}
                      </Button>
                    )}
                    {isAdmin && (n.state === 'PUBLISHED' || n.state === 'SCHEDULED') && !n.notifiedAt && (
                      <Button size="small" onClick={() => act.mutate({ note: n, action: 'unpublish' })}>
                        Taslağa al
                      </Button>
                    )}
                    {isAdmin && n.state !== 'ARCHIVED' && n.state !== 'DRAFT' && (
                      <Button size="small" onClick={() => act.mutate({ note: n, action: 'archive' })}>
                        Arşivle
                      </Button>
                    )}
                    {isAdmin && n.state === 'ARCHIVED' && (
                      <Button size="small" onClick={() => act.mutate({ note: n, action: 'restore' })}>
                        Arşivden çıkar
                      </Button>
                    )}
                    {isAdmin && n.state === 'DRAFT' && !n.notifiedAt && (
                      <Button size="small" color="error" onClick={() => setRemoving(n)}>
                        Sil
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!list.data?.items.length && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
                      Bu durumda not yok.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {editing && <NoteDialog note={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {publishing && <PublishDialog note={publishing} onClose={() => setPublishing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="Taslak silinsin mi?"
        text={`"${removing?.title ?? ''}" kalıcı olarak silinir. Hiç yayınlanmamış taslaklar silinebilir.`}
        confirmLabel="Sil"
        danger
        busy={act.isPending}
        error={act.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && act.mutate({ note: removing, action: 'delete' })}
      />
    </Box>
  );
}
