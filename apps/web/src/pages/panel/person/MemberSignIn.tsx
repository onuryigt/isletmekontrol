/** Personel kartı › Hesap: kişinin açık oturumları, telefonunu bağlama ve paneli onun gözünden görme. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem, ListItemText, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDateTime, timeOf } from '../../../lib/format';
import { type AppAccess, type MemberSession, type MemberView, notManageable, type PhoneLinkCreated, useMemberPhoneLink, useMemberSessions } from '../../../lib/memberAccess';
import { PERSON_INVALIDATE } from '../../../lib/personnel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession, VIEW_KEY } from '../../../lib/session';

export function MemberSessions({ id, name }: { id: string; name: string }) {
  const q = useMemberSessions(id, true);
  const [closing, setClosing] = useState<MemberSession | 'all' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const close = useAccountMutation<MemberSession | 'all', { closed: number }>(
    (api, s) => (s === 'all' ? api.post(`/members/${id}/sessions/close-all`, {}) : api.delete(`/members/${id}/sessions/${s.id}`)),
    ['member-sessions'],
  );
  if (notManageable(q.error)) return null;
  const items = q.data?.items ?? [];
  return (
    <SectionCard
      title={t('Açık oturumlar ve cihazlar')}
      subtitle={t('Kişinin bu hesaba girdiği telefon ve bilgisayarlar. Kapatılan cihazda yeniden giriş yapmak gerekir.')}
      action={
        q.data && (
          <Button color="error" sx={{ minHeight: 48 }} onClick={() => setClosing('all')}>
            {t('Hepsini kapat')}
          </Button>
        )
      }
    >
      {done && (
        <Alert severity="success" sx={{ mb: 1 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {q.isPending ? (
        <Loading rows={2} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bu hesapta açık oturumu yok.')}
        </Typography>
      ) : (
        <List dense disablePadding aria-label={t('Açık oturumlar')}>
          {items.map((s) => (
            <ListItem key={s.id} disableGutters divider sx={{ gap: 1 }}>
              <ListItemText
                primary={s.device.label}
                secondary={[
                  s.app && (s.appVersion ? t('Uygulama {surum}', { surum: s.appVersion }) : t('Uygulama')),
                  t('Son etkinlik {zaman}', { zaman: fmtDateTime(s.lastSeenAt) }),
                  t('İlk giriş {zaman}', { zaman: fmtDateTime(s.firstSeenAt) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
                sx={{ overflowWrap: 'anywhere' }}
              />
              <Button size="small" color="error" sx={{ minHeight: 44, flexShrink: 0 }} onClick={() => setClosing(s)}>
                {t('Kapat')}
              </Button>
            </ListItem>
          ))}
        </List>
      )}
      <ConfirmDialog
        open={!!closing}
        title={closing === 'all' ? t('Bütün oturumlar kapatılsın mı?') : t('Oturum kapatılsın mı?')}
        text={
          closing === 'all'
            ? t('{ad} bu hesaptan bütün cihazlarda çıkar ve yeniden giriş yapar. Hesaba girmesini engellemek için kişiyi pasife alın.', { ad: name })
            : t('{cihaz} cihazındaki oturum hemen kapanır; o cihazda yeniden giriş yapmak gerekir.', { cihaz: closing?.device.label ?? '' })
        }
        confirmLabel={closing === 'all' ? t('Hepsini kapat') : t('Oturumu kapat')}
        danger
        busy={close.isPending}
        error={close.error}
        onClose={() => {
          setClosing(null);
          close.reset();
        }}
        onConfirm={() =>
          closing &&
          close.mutate(closing, {
            onSuccess: () => {
              setDone(closing === 'all' ? t('Bütün oturumlar kapatıldı.') : t('Oturum kapatıldı.'));
              setClosing(null);
            },
          })
        }
      />
    </SectionCard>
  );
}

/** Yalnız telefon uygulamasından girişi durdurur; kişi tarayıcıda ve kasada çalışmayı sürdürür. */
export function MemberAppAccess({ id, name }: { id: string; name: string }) {
  const q = useMemberSessions(id, true);
  const [asking, setAsking] = useState(false);
  const save = useAccountMutation<boolean, AppAccess>((api, allowed) => api.put(`/members/${id}/app-access`, { allowed }), ['member-sessions', 'member-phone-link']);
  const state = q.data?.appAccess;
  if (!state) return null;
  return (
    <SectionCard
      title={t('Telefon uygulaması')}
      subtitle={t('Kişinin yalnız telefon uygulamasından bu hesaba girişini durdurun. Tarayıcı ve kasa etkilenmez.')}
      action={
        state.allowed ? (
          <Button color="error" sx={{ minHeight: 48 }} onClick={() => setAsking(true)}>
            {t('Girişi durdur')}
          </Button>
        ) : (
          <Button sx={{ minHeight: 48 }} disabled={save.isPending} onClick={() => save.mutate(true)}>
            {t('Yeniden aç')}
          </Button>
        )
      }
    >
      <ErrorAlert error={asking ? null : save.error} />
      <Typography variant="body2" color="text.secondary">
        {state.allowed || !state.stoppedAt
          ? t('Uygulamadan girebilir.')
          : t('Durduruldu: {zaman} · {ad}', { zaman: fmtDateTime(state.stoppedAt), ad: state.stoppedByName ?? t('Yönetici') })}
      </Typography>
      <ConfirmDialog
        open={asking}
        title={t('Telefon uygulamasından giriş durdurulsun mu?')}
        text={t('{ad} telefon uygulamasında bu hesabı açamaz ve bildirim almaz; kasaya telefonuyla QR okutarak giriyorsa onu da yapamaz. Tarayıcıdan ve kasadan girmeyi sürdürür.', { ad: name })}
        confirmLabel={t('Girişi durdur')}
        danger
        busy={save.isPending}
        error={save.error}
        onClose={() => {
          setAsking(false);
          save.reset();
        }}
        onConfirm={() => save.mutate(false, { onSuccess: () => setAsking(false) })}
      />
    </SectionCard>
  );
}

export function MemberPhoneLink({ id, name }: { id: string; name: string }) {
  const [created, setCreated] = useState<PhoneLinkCreated | null>(null);
  const q = useMemberPhoneLink(id, true, !!created);
  const stopped = useMemberSessions(id, true).data?.appAccess?.allowed === false;
  const create = useAccountMutation<void, PhoneLinkCreated>((api) => api.post(`/members/${id}/phone-link`, {}), ['member-phone-link']);
  const cancel = useAccountMutation<void>((api) => api.delete(`/members/${id}/phone-link`), ['member-phone-link']);
  const link = q.data?.link ?? null;
  const qc = useQueryClient();
  const used = !!created && link?.status === 'USED' && link.createdAt === created.createdAt;
  useEffect(() => {
    // Kasa personeli e-postasını kurunca kart ve oturum listesi de değişir.
    if (used) for (const key of [...PERSON_INVALIDATE, 'member-sessions']) void qc.invalidateQueries({ queryKey: [key] });
  }, [used, qc]);
  if (notManageable(q.error)) return null;
  const setup = q.data?.mode === 'SETUP';
  const waiting = link?.status === 'WAITING';
  return (
    <SectionCard
      title={t('Telefonunu bağla')}
      subtitle={setup ? t('Kişi QR kodunu kendi telefonunda okutur, e-postasını ve parolasını kendisi yazar. Siz parolayı görmezsiniz.') : t('Kişi QR kodunu kendi telefonunda okutur ve kendi parolasıyla girer.')}
      action={
        q.data && (
          <Button sx={{ minHeight: 48 }} disabled={create.isPending || stopped} onClick={() => create.mutate(undefined, { onSuccess: setCreated })}>
            {waiting ? t('Yeni QR oluştur') : t('QR oluştur')}
          </Button>
        )
      }
    >
      <ErrorAlert error={q.error ?? create.error ?? cancel.error} />
      {q.isPending ? (
        <Loading rows={1} />
      ) : (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
            {stopped
              ? t('Telefon uygulamasından girişi durdurulmuş; önce yeniden açın.')
              : !link
              ? t('Henüz bağlantı oluşturulmadı.')
              : link.status === 'USED'
                ? t('Telefon {zaman} bağlandı.', { zaman: fmtDateTime(link.usedAt ?? link.createdAt) })
                : waiting
                  ? t('Bağlantı bekliyor; {saat} saatine kadar geçerli.', { saat: timeOf(link.expiresAt) })
                  : link.status === 'EXPIRED'
                    ? t('Son bağlantının süresi doldu.')
                    : t('Son bağlantı iptal edildi.')}
          </Typography>
          {waiting && (
            <Button size="small" color="error" sx={{ minHeight: 44 }} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {t('Bağlantıyı iptal et')}
            </Button>
          )}
        </Stack>
      )}
      {created && <PhoneLinkDialog name={name} created={created} status={link && link.createdAt === created.createdAt ? link.status : 'WAITING'} onClose={() => setCreated(null)} />}
    </SectionCard>
  );
}

function PhoneLinkDialog({ name, created, status, onClose }: { name: string; created: PhoneLinkCreated; status: PhoneLinkCreated['status']; onClose(): void }) {
  const [copied, setCopied] = useState(false);
  const [late, setLate] = useState(false);
  // Sunucu yoklaması gecikse de süresi dolan kod ekranda kalmaz.
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), Math.max(0, new Date(created.expiresAt).getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [created.expiresAt]);
  const over = late || status === 'EXPIRED' || status === 'CANCELLED';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="telefon-bagla-baslik">
      <DialogTitle id="telefon-bagla-baslik">{t('{ad}: telefonunu bağla', { ad: name })}</DialogTitle>
      <DialogContent>
        {status === 'USED' ? (
          <Alert severity="success">{t('Telefon bağlandı.')}</Alert>
        ) : over ? (
          <Alert severity="warning">{t('Bu bağlantı artık geçerli değil. Yeni bir QR oluşturun.')}</Alert>
        ) : (
          <Stack spacing={1.5} alignItems="center">
            <Box sx={{ bgcolor: 'common.white', p: 1, borderRadius: 2, lineHeight: 0 }}>
              <img src={`data:image/svg+xml;utf8,${encodeURIComponent(created.qrSvg)}`} alt={t('Telefonu bağlama QR kodu')} width={232} height={232} />
            </Box>
            <Typography variant="body2" textAlign="center">
              {t('Kişi telefonunun kamerasıyla okutsun. {saat} saatine kadar, bir kez kullanılabilir.', { saat: timeOf(created.expiresAt) })}
            </Typography>
            <Typography variant="body2" color="text.secondary" textAlign="center">
              {t('Bağlantıyı yalnız bu kişiyle paylaşın.')}
            </Typography>
            <Button size="small" sx={{ minHeight: 44 }} onClick={() => void navigator.clipboard?.writeText(created.url).then(() => setCopied(true), () => undefined)}>
              {copied ? t('Kopyalandı') : t('Bağlantıyı kopyala')}
            </Button>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Paneli personelin gözünden, salt okunur açar. Jeton yalnız yeni sekmenin deposuna yazılır; adrese ve kalıcı depoya girmez. */
export function MemberViewAs({ id, name }: { id: string; name: string }) {
  const { api, view } = useSession();
  // Bu uçlar aynı sürümle geldi: oturum listesi gelmiyorsa sunucu eskidir ya da kişi yönetilemez.
  const q = useMemberSessions(id, !view);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [blocked, setBlocked] = useState(false);
  if (view || !q.data) return null;
  const start = async () => {
    setError(null);
    // Açılır pencere engelliyse görüntüleme hiç başlatılmaz.
    const tab = window.open('about:blank', '_blank');
    setBlocked(!tab);
    if (!tab) return;
    setBusy(true);
    try {
      tab.opener = null;
      tab.sessionStorage.clear();
      tab.document.title = t('Personelin gözünden gör');
      const v = await api.post<MemberView>(`/members/${id}/view`, {});
      tab.sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: v.viewToken, accountId: v.accountId, accountName: v.fullName, memberName: v.fullName, expiresAt: v.expiresAt, sessionId: v.viewSessionId }));
      tab.location.replace('/panel');
    } catch (e) {
      tab.close();
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SectionCard
      title={t('Personelin gözünden gör')}
      subtitle={t('Paneli {ad} hangi sayfaları görüyorsa öyle açar. Yeni sekmede 15 dakika sürer, hiçbir şey değiştirilemez.', { ad: name })}
      action={
        <Button sx={{ minHeight: 48 }} disabled={busy} onClick={() => void start()}>
          {t('Yeni sekmede aç')}
        </Button>
      }
    >
      {blocked && <Alert severity="warning">{t('Yeni sekme engellendi. Bu site için açılır pencerelere izin verip yeniden deneyin.')}</Alert>}
      <ErrorAlert error={error} />
      <Typography variant="body2" color="text.secondary">
        {t('Kişinin mesajları, izin ve prim kayıtları gibi özel sayfaları kapalıdır. Görüntüleme işlem geçmişine yazılır.')}
      </Typography>
    </SectionCard>
  );
}
