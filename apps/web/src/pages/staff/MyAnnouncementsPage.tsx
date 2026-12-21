/**
 * Duyurular, personel ekranı (42. aşama). Kişi kendisine gönderilen
 * duyuruları görür; açtığı duyuru okundu sayılır ve yöneticisi bunu görür.
 */
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Box, Card, CardActionArea, Stack, Typography } from '@mui/material';
import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { MY_ANNOUNCEMENTS_PATH, type MyAnnouncement, useAuthImage, useMyAnnouncement, useMyAnnouncements } from '../../lib/notices';
import { useAccountMutation } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

const READ_INVALIDATE = ['my-announcements', 'notifications', 'notifications-count'];

export function MyAnnouncementsPage() {
  const my = useMyAnnouncements();
  const items = my.data?.items ?? [];
  const unread = items.filter((a) => !a.read);
  const read = items.filter((a) => a.read);
  return (
    <StaffShell title={t('Duyurular')}>
      <ErrorAlert error={my.error} onRetry={() => void my.refetch()} />
      {my.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        !my.error && <EmptyState icon={<CampaignIcon />} title={t('Henüz duyuru yok')} text={t('Yöneticiniz bir duyuru gönderdiğinde burada görünür ve telefonunuza bildirim gelir.')} />
      ) : (
        <Stack spacing={2.5}>
          {unread.length > 0 && (
            <Box component="section" aria-label={t('Okunmamış duyurular')}>
              <SectionTitle text={t('Okunmamış ({n})', { n: unread.length })} />
              <Stack spacing={1.25}>
                {unread.map((a) => (
                  <AnnouncementCard key={a.id} item={a} />
                ))}
              </Stack>
            </Box>
          )}
          {read.length > 0 && (
            <Box component="section" aria-label={t('Okunan duyurular')}>
              <SectionTitle text={unread.length ? t('Okuduklarınız') : t('Duyurular')} />
              <Stack spacing={1.25}>
                {read.map((a) => (
                  <AnnouncementCard key={a.id} item={a} />
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      )}
    </StaffShell>
  );
}

function SectionTitle({ text }: { text: string }) {
  return (
    <Typography component="h2" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', mb: 1 }}>
      {text}
    </Typography>
  );
}

function AnnouncementCard({ item }: { item: MyAnnouncement }) {
  const navigate = useNavigate();
  return (
    <Card>
      <CardActionArea onClick={() => navigate(`${MY_ANNOUNCEMENTS_PATH}/${item.id}`)} sx={{ p: 2 }} aria-label={`${item.title}: ${item.read ? t('okundu') : t('okunmadı')}`}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={item.read ? 500 : 700} sx={{ overflowWrap: 'anywhere' }}>
              {item.title}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {item.body}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              {!item.read && <StatusBadge status="info" label={t('Yeni')} />}
              <Typography variant="body2" color="text.secondary">
                {[item.createdByName, item.sentAt ? fmtDateTime(item.sentAt) : null, item.hasImage ? t('görselli') : null].filter(Boolean).join(' · ')}
              </Typography>
            </Stack>
          </Box>
          <ChevronRightIcon color="action" />
        </Stack>
      </CardActionArea>
    </Card>
  );
}

export function MyAnnouncementPage() {
  const { id } = useParams<{ id: string }>();
  const detail = useMyAnnouncement(id);
  const a = detail.data;
  const markRead = useAccountMutation((x, annId: string) => x.post(`/announcements/my/${annId}/read`), READ_INVALIDATE);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (a && !a.read && sent.current !== a.id) {
      sent.current = a.id;
      markRead.mutate(a.id);
    }
  }, [a, markRead]);
  const image = useAuthImage(a?.hasImage ? `/announcements/my/${a.id}/image` : null, a?.id);
  return (
    <StaffShell title={t('Duyuru')} back={MY_ANNOUNCEMENTS_PATH}>
      <ErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />
      {detail.isPending ? (
        <Loading />
      ) : (
        a && (
          <Card component="article" sx={{ p: 2.5 }} aria-label={a.title}>
            <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>
              {a.title}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {[a.createdByName, a.sentAt ? fmtDateTime(a.sentAt) : null].filter(Boolean).join(' · ')}
            </Typography>
            {image && <Box component="img" src={image} alt={t('Duyuru görseli')} sx={{ display: 'block', width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 1, mt: 2 }} />}
            <Typography sx={{ mt: 2, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {a.read || markRead.isSuccess ? t('Okundu olarak işaretlendi; yöneticiniz duyuruyu okuduğunuzu görür.') : t('Okundu olarak işaretleniyor.')}
            </Typography>
            <ErrorAlert error={markRead.error} onRetry={() => a && markRead.mutate(a.id)} />
          </Card>
        )
      )}
    </StaffShell>
  );
}
