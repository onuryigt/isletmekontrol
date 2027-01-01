import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DoneIcon from '@mui/icons-material/Done';
import NotificationsIcon from '@mui/icons-material/NotificationsNone';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import {
  Badge,
  Box,
  Button,
  CircularProgress,
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Popover,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import type { NotificationItem, NotificationList } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useLiveNotices } from '../lib/liveNotices';
import { useSession } from '../lib/session';
import { ConfirmDialog, ErrorAlert } from './common';
import { NoticeToasts } from './NoticeToasts';
import { ReportNoticeDownload } from './ReportNoticeDownload';
import { NotificationSettingsDialog } from './NotificationSettings';
import { t } from '../i18n';

export type BellVariant = 'panel' | 'staff';

/**
 * Bildirime dokununca açılacak ekran. Kişinin kendisiyle ilgili olanlar (vardiyası,
 * kendisine verilen görev, izninin sonucu) personel ekranına; yöneticiyi
 * ilgilendirenler (onay bekleyen izin, tamamlanan görev, katılan kişi) panele gider.
 */
export function notificationTarget(
  n: Pick<NotificationItem, 'entityType' | 'kind'> & { link?: string | null; entityId?: string | null; body?: string | null },
  variant: BellVariant,
): string | null {
  if (n.kind === 'REPORT_FILE_READY' || n.kind === 'REPORT_FILE_FAILED') {
    if (variant !== 'panel') return null;
    // Yalnız raporun sabit iç yolu ve iki kimlik. Harici veya fazladan parametreli
    // bir bağlantıya gitme. Eski bildirimde dosyayı yalnız açık hesapta ara.
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const match = n.link?.match(/^\/panel\/raporlar\/dosyalar\?dosya=([^&]+)&hesap=([^&]+)$/);
    if (match && uuid.test(match[1]) && uuid.test(match[2]) && (!n.entityId || n.entityId === match[1])) return match[0];
    return n.entityId && uuid.test(n.entityId) ? '/panel/raporlar/dosyalar?dosya=' + n.entityId : null;
  }
  if (n.kind === 'POS_APPROVAL' && n.entityType === 'POS_APPROVAL') {
    const id = n.entityId;
    return id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? '/panel/satis-ekrani/onaylar?id=' + id : null;
  }
  // Devredilen şikâyet ve masadayken memnun kalmayan misafir: kaydın kendisi, yorumsuz puanda QR görüşleri.
  if (n.kind.startsWith('POS_COMPLAINT_')) {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/satis-ekrani\/(sikayetler|paket\/rapor)(\?[\w=&-]*)?$/.test(n.link) ? n.link : '/panel/satis-ekrani/sikayetler';
  }
  // Şüpheli işlem (37. aşama): Fişler sayfasının "Şüpheli işlemler" sekmesi,
  // şube seçili; tek fişse ayrıntısı açık. Sunucunun bağlantısı yalnızca bu
  // sayfayı gösteriyorsa kullanılır, değilse kayıttan kurulur.
  if (n.kind === 'SALES_SUSPICIOUS') {
    if (variant !== 'panel') return null;
    if (n.link && /^\/panel\/fisler(\?[\w=&-]*)?$/.test(n.link)) return n.link;
    const id = n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    if (id && n.entityType === 'SALE') return `/panel/fisler?sekme=supheli&fis=${id}`;
    if (id && n.entityType === 'BRANCH') return `/panel/fisler?sekme=supheli&sube=${id}`;
    return '/panel/fisler?sekme=supheli';
  }
  // Ciro hedefi ve gün içi satış uyarıları: sunucu genel bakışın gününü ve
  // şubesini bağlantıya yazar.
  if (n.kind.startsWith('SALES_')) {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel(\?[\w=&-]*)?$/.test(n.link) ? n.link : '/panel';
  }
  // Destek talebine yanıt (54. aşama): talebin yazışması açılır.
  if (n.kind.startsWith('SUPPORT_')) {
    if (variant !== 'panel') return null;
    const id = n.entityType === 'SUPPORT_TICKET' && n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    return id ? `/panel/destek/${id}` : '/panel/destek';
  }
  // Gün bitince açık kalan adisyon: şubenin kasa özeti.
  if (n.kind === 'POS_OPEN_TICKETS') {
    if (variant !== 'panel') return null;
    const id = n.entityType === 'BRANCH' && n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    return '/panel/satis-ekrani/kasa' + (id ? `?sube=${id}` : '');
  }
  // Gün sonu sayımında fark (33. aşama): ilgili sayım açılır.
  if (n.kind === 'COUNT_VARIANCE') {
    if (variant !== 'panel') return null;
    return n.entityType === 'COUNT_SESSION' && n.entityId ? `/panel/sayim?sayim=${encodeURIComponent(n.entityId)}` : '/panel/sayim';
  }
  // Belge onayı (45. aşama): kişiye gelenler Belgelerim'de, yöneticiye gelenler panelde açılır.
  if (n.kind.startsWith('DOCACK_')) {
    const docId = n.entityType === 'ACK_DOCUMENT' && n.entityId ? encodeURIComponent(n.entityId) : null;
    if (['DOCACK_QUESTION', 'DOCACK_REJECTED', 'DOCACK_OVERDUE_SUMMARY'].includes(n.kind)) {
      if (variant !== 'panel') return null;
      return docId ? `/panel/belge-onaylari/${docId}` : '/panel/belge-onaylari';
    }
    return docId ? `/m/belgelerim/${docId}` : '/m/belgelerim';
  }
  // Gider ve kasa (47. aşama): sunucu kapanışın şubesini ve gününü bağlantıya yazar.
  // Bu bildirimleri alan herkes kasa kapanışı ekranına girebilir.
  // Fatura bildirimleri (48. aşama) belgeyi açar; adres yalnızca belge kimliğiyle kurulur.
  if (n.kind === 'FINANCE_INVOICE_BATCH_READ') {
    if (variant !== 'panel') return null;
    // Toplu okuma partisi ya da formdan okunan tek belge.
    return n.link && /^\/panel\/finans\/(toplu-fatura-okuma\?parti=|faturalar\/yeni\?tur=alis&okunan=)[0-9a-f-]{36}$/i.test(n.link) ? n.link : '/panel/finans/toplu-fatura-okuma';
  }
  if (n.kind.startsWith('FINANCE_INVOICE_')) {
    if (variant !== 'panel') return null;
    return n.entityType === 'INVOICE' && n.entityId ? `/panel/finans/faturalar?belge=${encodeURIComponent(n.entityId)}` : '/panel/finans/faturalar';
  }
  // Şube ekstreye itiraz etti: o şubenin itiraz edilen dönemi açılır (dönem metnin başındadır).
  if (n.kind === 'FINANCE_STATEMENT_DISPUTED') {
    if (variant !== 'panel') return null;
    const range = /^(\d{4}-\d{2}-\d{2}) – (\d{4}-\d{2}-\d{2})/.exec(n.body ?? '');
    const sube = n.entityType === 'BRANCH' && n.entityId ? `&sube=${encodeURIComponent(n.entityId)}` : '';
    return `/panel/finans/merkez-ofis?sekme=ekstre${sube}${range ? `&baslangic=${range[1]}&bitis=${range[2]}` : ''}`;
  }
  // Gelen e-Fatura (55. aşama): e-Belge ekranı; adres yalnızca işletme kimliğini taşıyabilir.
  if (n.kind.startsWith('FINANCE_EINVOICE_')) {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/finans\/e-belge(\?businessId=[0-9a-f-]{36})?$/i.test(n.link) ? n.link : '/panel/finans/e-belge';
  }
  if (n.kind === 'FINANCE_EXPENSE_BUDGET') {
    if (variant !== 'panel') return null;
    return n.entityId ? `/panel/finans/giderler?sube=${encodeURIComponent(n.entityId)}` : '/panel/finans/giderler';
  }
  // Vade ve vergi hatırlatması: sunucunun yazdığı cari kart ya da vergi takvimi açılır.
  if (n.kind === 'FINANCE_DUE_REMINDER' || n.kind === 'FINANCE_TAX_DUE') {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/finans\/(cariler\/[0-9a-f-]{36}|vergi-takvimi)$/i.test(n.link) ? n.link : n.kind === 'FINANCE_TAX_DUE' ? '/panel/finans/vergi-takvimi' : '/panel/finans/tedarikciler';
  }
  if (n.kind.startsWith('FINANCE_')) {
    return n.link && /^\/panel\/finans\/kasa-kapanisi(\?[\w=&-]*)?$/.test(n.link) ? n.link : '/panel/finans/kasa-kapanisi';
  }
  // Stok (49. aşama): kritik stok bildirimi şubenin kritik listesini açar.
  // Bu bildirimi yalnızca stok durumunu görebilenler alır.
  if (n.kind.startsWith('STOCK_')) {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/stok\/durum(\?[\w=&-]*)?$/.test(n.link) ? n.link : '/panel/stok/durum';
  }
  // Katalog: fiyat ve menü değişikliği kataloğu, ürün önerisi ilgili şubenin önerilerini açar.
  if (n.kind.startsWith('CATALOG_')) {
    if (variant !== 'panel') return null;
    const at = /^\/panel\/satis-ekrani\/katalog\?(isletme=[0-9a-f-]{36}(?:&sube=[0-9a-f-]{36})?)$/i.exec(n.link ?? '');
    const proposal = /^CATALOG_PROPOSAL_(NEW|APPROVED|REJECTED)$/.exec(n.kind);
    if (!proposal) return at ? n.link! : '/panel/satis-ekrani/katalog';
    const status = { NEW: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED' }[proposal[1] as 'NEW' | 'APPROVED' | 'REJECTED'];
    return `/panel/satis-ekrani/urun-onerileri?${at ? `${at[1]}&` : ''}durum=${status}`;
  }
  // Yapay zekâ (56. aşama): kredi azaldı/bitti uyarısı kredi sekmesini açar.
  if (n.kind.startsWith('AI_')) {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/yapay-zeka(\?[\w=&-]*)?$/.test(n.link) ? n.link : '/panel/yapay-zeka?sekme=kredi';
  }
  // Operasyon denetimi (44. aşama): denetim açılır; personel görünümünde telefondaki doldurma ekranı.
  if (n.kind.startsWith('INSPECTION_')) {
    const id = n.entityType === 'INSPECTION' && n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    const base = variant === 'panel' ? '/panel/denetimler' : '/m/denetimler';
    return id ? `${base}/${id}` : base;
  }
  // Vardiya talepleri: doğrudan ilgili talep açılır (23. aşama).
  const requestId = n.entityType === 'SHIFT_REQUEST' && n.entityId ? encodeURIComponent(n.entityId) : null;
  if (n.kind === 'SHIFT_REQUEST_PENDING' || n.kind === 'SHIFT_REQUEST_EXPIRED_MANAGER') {
    if (variant !== 'panel') return null;
    return requestId ? `/panel/vardiya-talepleri?id=${requestId}` : '/panel/vardiya-talepleri';
  }
  if (['SHIFT_REQUEST_OFFERED', 'SHIFT_REQUEST_DECLINED', 'SHIFT_REQUEST_APPROVED', 'SHIFT_REQUEST_REJECTED', 'SHIFT_REQUEST_EXPIRED'].includes(n.kind)) {
    return requestId ? `/m/vardiya?talep=${requestId}` : '/m/vardiya';
  }
  // Açık vardiyalar (25. aşama): ilgili vardiya öne alınır.
  const openShiftId = n.entityType === 'OPEN_SHIFT' && n.entityId ? encodeURIComponent(n.entityId) : null;
  if (n.kind === 'SHIFT_OPEN_APPLIED') {
    if (variant !== 'panel') return null;
    return openShiftId ? `/panel/acik-vardiyalar?id=${openShiftId}` : '/panel/acik-vardiyalar';
  }
  if (['SHIFT_OPEN_POSTED', 'SHIFT_OPEN_NOT_SELECTED', 'SHIFT_OPEN_CANCELLED'].includes(n.kind)) {
    return openShiftId ? `/m/acik-vardiyalar?id=${openShiftId}` : '/m/acik-vardiyalar';
  }
  // Personel dosyası (39. aşama): belge uyarısı ve onay bekleyen düzeltme
  // kişinin kartındaki ilgili sekmeyi açar; kişinin kendi bildirimleri "Dosyam"a gider.
  if (n.kind === 'PERSONNEL_PROBATION_ENDING') return variant === 'panel' ? '/panel/kisiler' : null;
  if (n.kind.startsWith('PERSONNEL_')) {
    const toCard = n.link ? /^\/panel\/kisiler\/[0-9a-f-]{36}\?sekme=(belgeler|ozluk)$/.exec(n.link) : null;
    if (toCard) return variant === 'panel' ? n.link! : null;
    return '/m/dosyam';
  }
  // Alıcı günlerce yanıt vermediği için duran olay bildirimi: adresler sekmesi açılır.
  if (n.kind === 'WEBHOOK_PAUSED') return variant === 'panel' ? '/panel/ayarlar/api?sekme=bildirimler' : null;
  if (n.kind === 'OWNERSHIP_TRANSFERRED') return variant === 'panel' ? '/panel/kisiler' : null;
  // Duyurular (42. aşama): duyuru ve okuma hatırlatması kişinin duyuru sayfasını açar.
  if (n.kind === 'ANNOUNCEMENT' || n.kind === 'ANNOUNCEMENT_REMINDER') {
    const annId = n.entityType === 'ANNOUNCEMENT' && n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    return annId ? `/m/duyurular/${annId}` : '/m/duyurular';
  }
  // Haftalık özet (53. aşama): sunucu haftayı bağlantıya yazar; personel ekranında açılır.
  if (n.kind === 'WEEKLY_SUMMARY_READY') {
    return n.link && /^\/m\/haftalik-ozet\?hafta=\d{4}-\d{2}-\d{2}$/.test(n.link) ? n.link : '/m/haftalik-ozet';
  }
  // Yenilikler (51. aşama): yeniliğin ayrıntısı panelde açılır; personel görünümünde gidilecek yer yok.
  if (n.kind === 'RELEASE_NOTE' || n.kind === 'ACCOUNT_API_CHANGE') {
    if (variant !== 'panel') return null;
    return n.link && /^\/panel\/yenilikler\/[a-z0-9-]+$/.test(n.link) ? n.link : '/panel/yenilikler';
  }
  // Vardiya devri: sunucu şubeyi bağlantıya yazar; iki şubede çalışan doğru şubeye düşer.
  if (n.kind === 'SHIFT_HANDOVER') return n.link && /^\/m\/devir\?sube=[0-9a-f-]{36}$/i.test(n.link) ? n.link : '/m/devir';
  const personal: Record<string, string> = {
    SHIFT_OPEN_SELECTED: '/m/vardiya',
    LEAVE_APPROVED: '/m/izin',
    LEAVE_REJECTED: '/m/izin',
    TASK_ASSIGNED: '/m/gorevler',
    TASK_URGENT: '/m/gorevler',
    TASK_REVIEWED: '/m/gorevler',
    TASK_OVERDUE: '/m/gorevler',
    SHIFT_ASSIGNED: '/m/vardiya',
    SHIFT_CHANGED: '/m/vardiya',
    SHIFT_CANCELLED: '/m/vardiya',
    // Kendiliğinden giden hatırlatmalar (42. aşama).
    REMIND_SHIFT_TOMORROW: '/m/vardiya',
    REMIND_SHIFT_SOON: '/m/giris-cikis',
    REMIND_NOT_STARTED: '/m/giris-cikis',
    REMIND_CLOCK_OUT: '/m/giris-cikis',
    REMIND_TASK_DUE: '/m/gorevler',
    REMIND_TASK_OVERDUE: '/m/gorevler',
    // u-personel: yöneticinin gönderdiği vardiya listesi.
    SHIFT_LIST_SENT: '/m/vardiya',
  };
  const managerial: Record<string, string> = {
    LEAVE_REQUESTED: '/panel/izinler',
    TASK_COMPLETED: '/panel/gorevler',
    INVITATION_ACCEPTED: '/panel/kisiler',
    ATTENDANCE_NOT_STARTED_TEAM: '/panel/gec-kalanlar',
    ATTENDANCE_NO_SHOW_TEAM: '/panel/gec-kalanlar',
    ATTENDANCE_LATE_ARRIVAL_TEAM: '/panel/gec-kalanlar',
    ATTENDANCE_CLOCKOUT_FORGOTTEN_TEAM: '/panel/giris-cikis',
    TASK_OVERDUE_TEAM: '/panel/gorevler',
    TASK_DIGEST: '/panel/gorevler',
  };
  // Erişim isteği (üstünlük turu): hesap sahibi isteyen kişinin kartında rolünü düzenler.
  if (n.kind === 'ACCESS_REQUEST') {
    if (variant !== 'panel') return null;
    const id = n.entityType === 'MEMBER' && n.entityId && /^[0-9a-f-]{36}$/i.test(n.entityId) ? n.entityId : null;
    return id ? `/panel/kisiler/${id}` : '/panel/kisiler';
  }
  if (personal[n.kind]) return personal[n.kind];
  if (managerial[n.kind]) return variant === 'panel' ? managerial[n.kind] : null;
  if (n.entityType === 'ACCOUNT') return variant === 'panel' ? '/panel/gizlilik' : '/m/verilerim';
  return null;
}

const REFRESH_MS = 60_000;

/** Üst çubuktaki zil: okunmamış sayısı, son bildirimler, okundu işaretleme. */
export function NotificationBell({ variant, color }: { variant: BellVariant; color?: 'inherit' | 'default' }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [deleting, setDeleting] = useState<NotificationItem | null>(null);
  const { toasts, drop } = useLiveNotices();

  const count = useQuery({
    queryKey: ['notifications-count', accountId],
    queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'),
    enabled: !!accountId,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
  const list = useQuery({
    queryKey: ['notifications', accountId, onlyUnread, oldestFirst],
    queryFn: () => api.get<NotificationList>(`/notifications?limit=50${onlyUnread ? '&state=UNREAD' : ''}${oldestFirst ? '&order=asc' : ''}`),
    enabled: !!accountId && !!anchor,
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['notifications-count'] }),
      qc.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
  const markOne = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/notifications/${id}`), onSuccess: () => { setDeleting(null); return refresh(); } });
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh });

  const unread = list.data?.unread ?? count.data?.unread ?? 0;
  const items = list.data?.items ?? [];

  function open(n: NotificationItem) {
    if (!n.read) markOne.mutate(n.id);
    const to = notificationTarget(n, variant);
    // Açılır liste kapanırken odak zile döner. Yalnız seçilen dosya
    // odağı devralabilir. Kişi başka yere geçince bu izin sona erer.
    if (anchor && to?.startsWith('/panel/raporlar/dosyalar?dosya=')) {
      anchor.dataset.reportTarget = new URLSearchParams(to.split('?')[1]).get('dosya') ?? '';
    }
    setAnchor(null);
    if (to) navigate(to);
  }

  return (
    <>
      <IconButton
        color={color ?? 'default'}
        aria-label={unread ? t('Bildirimler, {unread} okunmamış', { unread }) : t('Bildirimler')}
        onBlur={e => { delete e.currentTarget.dataset.reportTarget; }}
        onClick={(e) => setAnchor(e.currentTarget)}
      >
        <Badge badgeContent={unread} color="error" max={99}>
          <NotificationsIcon />
        </Badge>
      </IconButton>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 360, maxWidth: 'calc(100vw - 24px)' } } }}
      >
        <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5 }}>
          <Typography fontWeight={700} sx={{ flex: 1 }}>
            {t('Bildirimler')}
          </Typography>
          {unread > 0 && (
            <Button size="small" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
              {t('Tümünü okundu say')}
            </Button>
          )}
          <IconButton
            size="small"
            aria-label={t('Bildirim ayarları')}
            onClick={() => {
              setAnchor(null);
              setSettingsOpen(true);
            }}
          >
            <SettingsIcon fontSize="small" />
          </IconButton>
        </Stack>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, pb: 1 }}>
          <ToggleButtonGroup exclusive size="small" value={onlyUnread} onChange={(_, v: boolean | null) => v !== null && setOnlyUnread(v)} aria-label={t('Gösterilecek bildirimler')}>
            <ToggleButton value={false} sx={{ minHeight: 40 }}>{t('Tümü')}</ToggleButton>
            <ToggleButton value sx={{ minHeight: 40 }}>{t('Okunmamış')}</ToggleButton>
          </ToggleButtonGroup>
          <Button size="small" onClick={() => setOldestFirst((v) => !v)} sx={{ minHeight: 40 }}>
            {oldestFirst ? t('Sıra: önce eski') : t('Sıra: önce yeni')}
          </Button>
        </Stack>
        <Divider />
        <Box sx={{ px: 2 }}>
          <ErrorAlert error={list.error ?? markAll.error ?? markOne.error} />
        </Box>
        {list.isPending ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress size={24} aria-label={t('Yükleniyor')} />
          </Box>
        ) : items.length === 0 ? (
          <Typography color="text.secondary" sx={{ px: 2, py: 4, textAlign: 'center' }}>
            {onlyUnread ? t('Okunmamış bildirim yok') : t('Henüz bildirim yok.')}
          </Typography>
        ) : (
          <List dense sx={{ maxHeight: 420, overflow: 'auto', py: 0 }} aria-label={t('Bildirim listesi')}>
            {items.map((n) => (
              <ListItem key={n.id} disablePadding sx={{ alignItems: 'flex-start', bgcolor: n.read ? undefined : 'action.hover', borderBottom: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                <ListItemButton onClick={() => open(n)} sx={{ alignItems: 'flex-start', minWidth: 0 }}>
                  {!n.read && <Box component="span" aria-label={t('Okunmadı')} sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'info.main', mt: 1, mr: 1, flexShrink: 0 }} />}
                  <ListItemText
                    primary={n.title}
                    primaryTypographyProps={{ fontWeight: n.read ? 400 : 600 }}
                    secondary={
                      <>
                        {n.body && (
                          <Typography variant="body2" component="span" display="block" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
                            {n.body}
                          </Typography>
                        )}
                        <Typography variant="caption" component="span" color="text.secondary">
                          {fmtDateTime(n.createdAt)}
                        </Typography>
                      </>
                    }
                  />
                </ListItemButton>
                {variant === 'panel' && <Box sx={{ px: 1 }}><ReportNoticeDownload n={n} onDone={() => { if (!n.read) markOne.mutate(n.id); }} /></Box>}
                </Box>
                <Stack sx={{ py: 0.5, pr: 0.5, flexShrink: 0 }}>
                  {!n.read && (
                    <IconButton aria-label={t('Okundu say: {title}', { title: n.title })} disabled={markOne.isPending} onClick={() => markOne.mutate(n.id)} sx={{ width: 40, height: 40 }}>
                      <DoneIcon fontSize="small" />
                    </IconButton>
                  )}
                  <IconButton aria-label={t('Sil: {title}', { title: n.title })} onClick={() => setDeleting(n)} sx={{ width: 40, height: 40 }}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </ListItem>
            ))}
          </List>
        )}
        {variant === 'panel' && (
          <>
            <Divider />
            <Box sx={{ px: 1, py: 0.5, textAlign: 'center' }}>
              <Button size="small" component={RouterLink} to="/panel/bildirimler" onClick={() => setAnchor(null)} fullWidth>
                {t('Tümünü gör')}
              </Button>
            </Box>
          </>
        )}
      </Popover>
      <NoticeToasts
        items={toasts}
        target={(n) => notificationTarget(n, variant)}
        onOpen={(n) => { drop(n.id); open(n); }}
        onClose={(n) => { drop(n.id); markOne.mutate(n.id); }}
        onExpire={(n) => drop(n.id)}
      />
      <ConfirmDialog
        open={!!deleting}
        title={t('Bildirim silinsin mi?')}
        text={t('"{title}" bildirimi silinir. Bu işlem geri alınamaz.', { title: deleting?.title ?? '' })}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => { remove.reset(); setDeleting(null); }}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
      {settingsOpen && <NotificationSettingsDialog onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
