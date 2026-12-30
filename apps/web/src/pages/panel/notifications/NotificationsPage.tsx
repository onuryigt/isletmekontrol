/**
 * Bildirimler sayfası: zilin açılır listesinden "Tümünü gör" ile gelinir.
 * Okunmamış/okunmuş/tümü süzgeci, tür seçimi, satır seçimi, seçilenleri okundu ya da okunmadı sayma ve silme,
 * okunmuşların tümünü silme. Silme her zaman onay penceresinden geçer ve
 * sunucu yalnız kişinin kendi bildirimlerini siler.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import NotificationsIcon from '@mui/icons-material/NotificationsNone';
import NotificationsOffIcon from '@mui/icons-material/NotificationsOffOutlined';
import UnreadIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { NotificationItem, NotificationList, NotificationPreferences } from '../../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { notificationTarget } from '../../../components/NotificationBell';
import { ReportNoticeDownload } from '../../../components/ReportNoticeDownload';
import { NotificationSettingsDialog } from '../../../components/NotificationSettings';
import { fmtDateTime } from '../../../lib/format';
import { supportsLive, useNoticeStart } from '../../../lib/liveNotices';
import { useSession } from '../../../lib/session';
import { t, tx } from '../../../i18n';

/** Sayfanın adresi; menü satırı ve zil bağlantısı bunu kullanır. */
export const NOTIFICATIONS_PATH = '/panel/bildirimler';

const PAGE_SIZE = 50;

type Filter = 'okunmamis' | 'okunmus' | 'tumu';
type Cursor = { before: string; beforeId?: string } | null;
/** Sunucu bir istekte en çok bu kadar kimlik alır. */
const MAX_IDS = 200;

/** Onay penceresinde ne silineceği. */
type PendingDelete = { kind: 'one'; item: NotificationItem } | { kind: 'selected'; ids: string[] } | { kind: 'read' };

export function deleteConfirmText(p: PendingDelete): { title: string; text: string } {
  if (p.kind === 'one') return { title: t('Bildirim silinsin mi?'), text: t('"{title}" bildirimi silinir. Bu işlem geri alınamaz.', { title: p.item.title }) };
  if (p.kind === 'selected') return { title: t('{length} bildirim silinsin mi?', { length: p.ids.length }), text: t('Seçilen bildirimler silinir. Bu işlem geri alınamaz.') };
  return { title: t('Okunmuş bildirimler silinsin mi?'), text: t('Okunmuş bildirimlerin tümü silinir; okunmamışlar kalır. Bu işlem geri alınamaz.') };
}

const categoryName = (c: { code: string; label: string } | undefined) => (!c ? '' : c.code === 'REPORTS' ? t('Rapor dosyaları') : t(c.label));

/** "Bu türü sessize al" süreleri (sunucu da yalnız bunları kabul eder). */
export const MUTE_CHOICES: { days: number | null; label: string }[] = [
  { days: 1, label: tx('1 gün') },
  { days: 7, label: tx('1 hafta') },
  { days: 30, label: tx('30 gün') },
  { days: null, label: tx('Süresiz') },
];

export function NotificationsPage() {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [params, setParams] = useSearchParams();
  // Okunmuş süzgeci, tür seçimi ve okunmadı yapma yeni sunucudadır; hangisi olduğu öğrenilmeden süzgeçli istek gitmez.
  const start = useNoticeStart();
  const rich = supportsLive(start.data);
  const asked = params.get('durum');
  const wantsRich = asked === 'okunmus' || !!params.get('tur');
  const filter: Filter = asked === 'okunmamis' ? 'okunmamis' : asked === 'okunmus' && rich ? 'okunmus' : 'tumu';
  const prefs = useQuery({ queryKey: ['notification-prefs', accountId], queryFn: () => api.get<NotificationPreferences>('/notifications/preferences'), enabled: !!accountId && rich });
  const known = prefs.data?.categories ?? [];
  const categories = rich ? (params.get('tur') ?? '').split(',').filter((c) => /^[A-Z_]+$/.test(c) && (!prefs.data || known.some((k) => k.code === c))) : [];
  const category = categories.join(',');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const list = useInfiniteQuery({
    queryKey: ['notifications', accountId, 'page', filter, category],
    queryFn: ({ pageParam }) =>
      api.get<NotificationList>(
        `/notifications?limit=${PAGE_SIZE}${filter === 'okunmamis' ? '&unread=true' : filter === 'okunmus' ? '&state=READ' : ''}${category ? `&category=${category}` : ''}${pageParam ? `&before=${encodeURIComponent(pageParam.before)}${pageParam.beforeId ? `&beforeId=${pageParam.beforeId}` : ''}` : ''}`,
      ),
    initialPageParam: null as Cursor,
    getNextPageParam: (last): Cursor | undefined => (last.next !== undefined ? last.next ?? undefined : last.items.length === PAGE_SIZE ? { before: last.items[last.items.length - 1].createdAt } : undefined),
    enabled: !!accountId && !(wantsRich && start.isPending),
  });
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const first = list.data?.pages[0];
  const unread = first?.unread ?? 0;
  const total = first?.total;
  const readCount = total === undefined ? undefined : total - unread;

  const refresh = () =>
    Promise.all([qc.invalidateQueries({ queryKey: ['notifications-count'] }), qc.invalidateQueries({ queryKey: ['notifications'] })]);

  const markOne = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: refresh });
  const markSelected = useMutation({
    mutationFn: (ids: string[]) => api.post('/notifications/read-selected', { ids }),
    onSuccess: async () => {
      setSelected(new Set());
      await refresh();
    },
  });
  const markUnread = useMutation({
    mutationFn: (ids: string[]) => (ids.length === 1 ? api.post(`/notifications/${ids[0]}/unread`) : api.post('/notifications/unread-selected', { ids: ids.slice(0, MAX_IDS) })),
    onSuccess: async (_, ids) => {
      setSelected((now) => new Set([...now].filter((id) => ids.indexOf(id) >= MAX_IDS)));
      await refresh();
    },
  });
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh });
  const [mutedNote, setMutedNote] = useState<{ kind: string; title: string; label: string } | null>(null);
  const mute = useMutation({
    mutationFn: (v: { item: NotificationItem; days: number | null }) =>
      api.post<NotificationPreferences>('/notifications/mute-kind', { kind: v.item.kind, days: v.days }),
    onSuccess: (data, v) => {
      qc.setQueryData(['notification-prefs', accountId], data);
      setMutedNote({ kind: v.item.kind, title: v.item.title, label: MUTE_CHOICES.find((c) => c.days === v.days)?.label ?? '' });
    },
  });
  const unmute = useMutation({
    mutationFn: (kind: string) => api.post<NotificationPreferences>('/notifications/unmute-kind', { kind }),
    onSuccess: (data) => {
      qc.setQueryData(['notification-prefs', accountId], data);
      setMutedNote(null);
    },
  });
  const remove = useMutation({
    mutationFn: (p: PendingDelete) =>
      p.kind === 'one'
        ? api.delete(`/notifications/${p.item.id}`)
        : api.post('/notifications/delete', p.kind === 'selected' ? { ids: p.ids } : { scope: 'READ' }),
    onSuccess: async () => {
      setPending(null);
      setSelected(new Set());
      await refresh();
    },
  });

  // Görünmeyen (süzgeçle gizlenen ya da silinen) satırlar seçimde kalmasın.
  const visibleSelected = items.filter((n) => selected.has(n.id)).map((n) => n.id);
  const allChecked = items.length > 0 && visibleSelected.length === items.length;
  const someChecked = visibleSelected.length > 0 && !allChecked;
  const selectedUnread = items.filter((n) => selected.has(n.id) && !n.read).map((n) => n.id);

  const selectedRead = items.filter((n) => selected.has(n.id) && n.read).map((n) => n.id);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allChecked ? new Set() : new Set(items.map((n) => n.id)));
  }

  function setFilter(f: Filter) {
    const next = new URLSearchParams(params);
    if (f !== 'tumu') next.set('durum', f);
    else next.delete('durum');
    setParams(next, { replace: true });
    setSelected(new Set());
  }

  function setCategories(codes: string[]) {
    const next = new URLSearchParams(params);
    if (codes.length) next.set('tur', codes.join(','));
    else next.delete('tur');
    setParams(next, { replace: true });
    setSelected(new Set());
  }

  function open(n: NotificationItem) {
    if (!n.read) markOne.mutate(n.id);
    const to = notificationTarget(n, 'panel');
    if (to) navigate(to);
  }

  const confirm = pending ? deleteConfirmText(pending) : null;
  const busy = markSelected.isPending || markAll.isPending || markUnread.isPending || remove.isPending;

  return (
    <Box sx={{ maxWidth: 900 }}>
      <PageHeader
        title={t('Bildirimler')}
        subtitle={t('Size gelen bütün bildirimler. Seçip okundu sayabilir ya da silebilirsiniz.')}
        action={
          <Button data-tour="e-bildirim-ayar" startIcon={<SettingsIcon />} onClick={() => setSettingsOpen(true)}>
            {t('Bildirim ayarları')}
          </Button>
        }
      />
      <Tabs data-tour="e-bildirim-suzgec" value={filter} onChange={(_, v: Filter) => setFilter(v)} sx={{ mb: 2 }} aria-label={t('Bildirim süzgeci')}>
        <Tab value="tumu" label={total === undefined ? t('Tümü') : t('Tümü ({total})', { total })} />
        <Tab value="okunmamis" label={t('Okunmamış ({unread})', { unread })} />
        {rich && <Tab value="okunmus" label={readCount === undefined ? t('Okunmuş') : t('Okunmuş ({n})', { n: readCount })} />}
      </Tabs>
      {rich && known.length > 0 && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
          <TextField
            select
            size="small"
            label={t('Tür')}
            value={categories}
            onChange={(e) => setCategories(typeof e.target.value === 'string' ? e.target.value.split(',').filter(Boolean) : (e.target.value as string[]))}
            slotProps={{ select: { multiple: true, displayEmpty: true, renderValue: (v) => (v as string[]).map((c) => categoryName(known.find((k) => k.code === c))).join(', ') || t('Bütün türler') }, inputLabel: { shrink: true } }}
            sx={{ minWidth: 220, maxWidth: 420, flex: { xs: '1 1 220px', sm: '0 1 320px' } }}
          >
            {known.map((k) => (
              <MenuItem key={k.code} value={k.code}>
                <Checkbox size="small" checked={categories.includes(k.code)} tabIndex={-1} sx={{ p: 0.5, marginInlineEnd: 1 }} />
                {categoryName(k)}
              </MenuItem>
            ))}
          </TextField>
          {categories.length > 0 && (
            <Button onClick={() => setCategories([])} sx={{ minHeight: 44 }}>
              {t('Türleri temizle')}
            </Button>
          )}
        </Stack>
      )}
      <ErrorAlert error={list.error ?? markSelected.error ?? markAll.error ?? markOne.error ?? markUnread.error ?? mute.error ?? unmute.error} />
      {mutedNote && (
        <Alert
          severity="success"
          sx={{ mb: 2 }}
          onClose={() => setMutedNote(null)}
          action={
            <Button color="inherit" size="small" disabled={unmute.isPending} onClick={() => unmute.mutate(mutedNote.kind)}>
              {t('Geri al')}
            </Button>
          }
        >
          {mutedNote.label === 'Süresiz'
            ? t('"{tur}" türündeki bildirimler siz açana kadar gelmeyecek. Bildirim ayarlarından da açabilirsiniz.', { tur: mutedNote.title })
            : t('"{tur}" türündeki bildirimler {sure} boyunca gelmeyecek. Bildirim ayarlarından da açabilirsiniz.', { tur: mutedNote.title, sure: t(mutedNote.label) })}
        </Alert>
      )}

      {list.isPending ? (
        <Loading label={t('Bildirimler yükleniyor')} />
      ) : list.isError ? null : items.length === 0 ? (
        <EmptyState
          icon={<NotificationsIcon />}
          title={category ? t('Seçtiğiniz türde bildirim yok') : filter === 'okunmamis' ? t('Okunmamış bildirim yok') : filter === 'okunmus' ? t('Okunmuş bildirim yok') : t('Henüz bildirim yok')}
          text={category || filter === 'okunmus' ? undefined : filter === 'okunmamis' ? t('Bütün bildirimlerinizi okudunuz.') : t('Size bir şey atandığında ya da onayınız gerektiğinde burada görünür.')}
          action={
            category ? (
              <Button onClick={() => setCategories([])}>{t('Türleri temizle')}</Button>
            ) : filter !== 'tumu' ? (
              <Button onClick={() => setFilter('tumu')}>{t('Tümünü göster')}</Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Card
            variant="outlined"
            sx={{ px: 1, py: 0.5, mb: 1.5, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}
            role="toolbar"
            aria-label={t('Toplu işlemler')}
            data-tour="e-bildirim-toplu"
          >
            <Checkbox
              checked={allChecked}
              indeterminate={someChecked}
              onChange={toggleAll}
              inputProps={{ 'aria-label': allChecked ? t('Seçimi kaldır') : t('Görünen bildirimlerin tümünü seç') }}
            />
            <Typography variant="body2" sx={{ flex: '1 1 auto', minWidth: 90 }} aria-live="polite">
              {visibleSelected.length ? t('{length} seçili', { length: visibleSelected.length }) : t('{n} bildirim', { n: first?.matching ?? items.length })}
            </Typography>
            {visibleSelected.length > 0 ? (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button size="small" startIcon={<DoneAllIcon />} disabled={busy || selectedUnread.length === 0} onClick={() => markSelected.mutate(selectedUnread)}>
                  {t('Okundu say')}
                </Button>
                {rich && (
                  <Button size="small" startIcon={<UnreadIcon />} disabled={busy || selectedRead.length === 0} onClick={() => markUnread.mutate(selectedRead)}>
                    {t('Okunmadı yap')}
                  </Button>
                )}
                <Button size="small" color="error" startIcon={<DeleteIcon />} disabled={busy} onClick={() => setPending({ kind: 'selected', ids: visibleSelected })}>
                  {t('Seçilenleri sil')}
                </Button>
              </Stack>
            ) : category ? null : (
              // Bu iki düğme bütün bildirimlere işler; tür seçiliyken yanıltmasın diye görünmez.
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {unread > 0 && (
                  <Button size="small" startIcon={<DoneAllIcon />} disabled={busy} onClick={() => markAll.mutate()}>
                    {t('Tümünü okundu say')}
                  </Button>
                )}
                {(readCount === undefined || readCount > 0) && (
                  <Button size="small" color="error" startIcon={<DeleteIcon />} disabled={busy} onClick={() => setPending({ kind: 'read' })}>
                    {t('Okunmuşları sil')}
                  </Button>
                )}
              </Stack>
            )}
          </Card>

          <Stack component="ul" aria-label={t('Bildirim listesi')} data-tour="e-bildirim-liste" spacing={narrow ? 1 : 0} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {items.map((n) => (
              <NotificationRow
                key={n.id}
                n={n}
                narrow={narrow}
                checked={selected.has(n.id)}
                onToggle={() => toggle(n.id)}
                onOpen={() => open(n)}
                onDownloaded={() => { if (!n.read) markOne.mutate(n.id); }}
                onDelete={() => setPending({ kind: 'one', item: n })}
                onUnread={rich && n.read ? () => markUnread.mutate([n.id]) : undefined}
                onMute={n.mutable ? (days) => mute.mutate({ item: n, days }) : undefined}
                canOpen={!!notificationTarget(n, 'panel')}
              />
            ))}
          </Stack>
          {list.hasNextPage && (
            <Box sx={{ textAlign: 'center', mt: 2 }}>
              <Button onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                {list.isFetchingNextPage ? t('Yükleniyor…') : t('Daha eski bildirimler')}
              </Button>
            </Box>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!pending}
        title={confirm?.title ?? ''}
        text={confirm?.text ?? ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => pending && remove.mutate(pending)}
        onClose={() => {
          setPending(null);
          remove.reset();
        }}
      />
      {settingsOpen && <NotificationSettingsDialog onClose={() => setSettingsOpen(false)} />}
    </Box>
  );
}

function NotificationRow({
  n,
  narrow,
  checked,
  canOpen,
  onToggle,
  onOpen,
  onDownloaded,
  onDelete,
  onUnread,
  onMute,
}: {
  n: NotificationItem;
  narrow: boolean;
  checked: boolean;
  canOpen: boolean;
  onToggle(): void;
  onOpen(): void;
  onDownloaded(): void;
  onDelete(): void;
  onUnread?: () => void;
  /** Yoksa bu tür sessize alınamaz (hesap bildirimleri). */
  onMute?: (days: number | null) => void;
}) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const content = (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        {!n.read && (
          <Box component="span" aria-label={t('Okunmadı')} role="img" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'info.main', flexShrink: 0 }} />
        )}
        {canOpen ? (
          <Typography
            component="button"
            type="button"
            onClick={onOpen}
            sx={{
              all: 'unset',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              minHeight: 44,
              fontWeight: n.read ? 400 : 600,
              overflowWrap: 'anywhere',
              '&:hover': { textDecoration: 'underline' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2, borderRadius: 0.5 },
            }}
          >
            {n.title}
          </Typography>
        ) : (
          <Typography fontWeight={n.read ? 400 : 600} sx={{ overflowWrap: 'anywhere' }}>
            {n.title}
          </Typography>
        )}
      </Stack>
      {n.body && (
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
          {n.body}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary">
        {fmtDateTime(n.createdAt)}
      </Typography>
      <ReportNoticeDownload n={n} onDone={onDownloaded} />
    </Box>
  );
  const check = <Checkbox checked={checked} onChange={onToggle} inputProps={{ 'aria-label': t('Seç: {title}', { title: n.title }) }} sx={{ mt: -0.5 }} />;
  const del = (
    <Stack direction="row" sx={{ flexShrink: 0 }}>
      {onUnread && (
        <Tooltip title={t('Okunmadı yap')}>
          <IconButton aria-label={t('Okunmadı yap: {title}', { title: n.title })} onClick={onUnread} size="small">
            <UnreadIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {onMute && (
        <>
          <Tooltip title={t('Bu türü sessize al')}>
            <IconButton
              aria-label={t('Bu türü sessize al: {title}', { title: n.title })}
              aria-haspopup="menu"
              onClick={(e) => setMenuAnchor(e.currentTarget)}
              size="small"
            >
              <NotificationsOffIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
            {MUTE_CHOICES.map((c) => (
              <MenuItem
                key={c.label}
                onClick={() => {
                  setMenuAnchor(null);
                  onMute(c.days);
                }}
              >
                {c.days === null ? t('Süresiz sessize al') : t('{sure} sessize al', { sure: t(c.label) })}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
      <Tooltip title={t('Sil')}>
        <IconButton aria-label={t('Sil: {title}', { title: n.title })} onClick={onDelete} size="small">
          <DeleteIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Stack>
  );

  if (narrow) {
    return (
      <Card component="li" variant="outlined" data-testid="notification-card" sx={{ p: 1, bgcolor: n.read ? undefined : 'action.hover' }}>
        <Stack direction="row" alignItems="flex-start" spacing={0.5}>
          {check}
          {content}
          {del}
        </Stack>
      </Card>
    );
  }
  return (
    <Box
      component="li"
      data-testid="notification-row"
      sx={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 1,
        px: 1,
        py: 1,
        borderBottom: '1px solid',
        borderColor: 'divider',
        bgcolor: n.read ? undefined : 'action.hover',
      }}
    >
      {check}
      {content}
      {del}
    </Box>
  );
}
