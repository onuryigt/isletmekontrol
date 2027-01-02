/**
 * Personel kartı (39. aşama): kişinin künyesi ve sekmeleri. Sekmeler
 * `tabRegistry.ts` kaydından gelir; hangisinin açık ya da kilitli olduğunu
 * sunucu belirler. Açık sekme adreste tutulur: `?sekme=belgeler`.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import LockIcon from '@mui/icons-material/LockOutlined';
import { Avatar, Box, Button, Chip, Stack, Tab, Tabs, Typography } from '@mui/material';
import { Suspense } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { dsOf, useDs } from '../../../design/ds';
import { fmtDate } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { DEPARTURE_REASON_LABEL, initialsOf, PERSON_STATE, usePersonCard, usePersonPhoto } from '../../../lib/personnel';
import { regionLabels, useMemberProfile } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { tenureText } from '../PersonProfilePage';
import { NowBadge } from '../personShared';
import { LockedTab } from './parts';
import { visibleTabs } from './tabRegistry';
import { t as translate } from '../../../i18n';

export function PersonDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: access } = useAccess();
  const card = usePersonCard(id);
  // Şu anki durum, birim adları ve ekipteki süre ay görünümünün yanıtından gelir. İstek kartla birlikte
  // çıkar ve "Genel görünüm" sekmesiyle ortak önbelleği kullanır; gelmezse künye karttaki bilgiyle çizilir.
  const month = useMemberProfile(id, undefined);
  const [params, setParams] = useSearchParams();
  const ds = useDs();
  const photo = usePersonPhoto(card.data?.person.hasPhoto ? `/personnel/people/${id}/photo` : null, card.dataUpdatedAt);

  const back = (
    <Button component={RouterLink} to="/panel/kisiler" startIcon={<ArrowBackIcon />} sx={{ mb: 1.5, ml: -1 }}>
      {translate('Kişiler')}
    </Button>
  );

  // Künye iki yanıt da belli olunca çizilir: birim adları ve durum rozeti sonradan yer değiştirmesin.
  if (card.isPending || month.isLoading) {
    return (
      <>
        {back}
        <Loading />
      </>
    );
  }
  if (card.isError || !card.data || !id) {
    const missing = card.error instanceof ApiError && (card.error.status === 404 || card.error.status === 403);
    return (
      <>
        {back}
        {missing ? (
          <EmptyState title={translate('Kişi bulunamadı')} text={translate('Bu kişi hesapta yok ya da kartını görme yetkiniz yok.')} action={<Button component={RouterLink} to="/panel/kisiler">{translate('Kişilere dön')}</Button>} />
        ) : (
          <ErrorAlert error={card.error} onRetry={() => void card.refetch()} />
        )}
      </>
    );
  }

  const p = card.data.person;
  const tabs = visibleTabs(card.data, access);
  const wanted = params.get('sekme');
  const current = tabs.find((t) => t.def.slug === wanted) ?? tabs[0];
  const goTo = (slug: string) => {
    const next = new URLSearchParams(params);
    if (slug === tabs[0]?.def.slug) next.delete('sekme');
    else next.set('sekme', slug);
    setParams(next, { replace: true });
  };
  const Current = current?.def.Component;

  return (
    <>
      {back}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2.5 }}>
        <Avatar
          src={photo ?? undefined}
          alt=""
          sx={(t) => ({
            width: 64,
            height: 64,
            bgcolor: p.state === 'ACTIVE' ? dsOf(t).accentSoft : dsOf(t).surface2,
            color: p.state === 'ACTIVE' ? dsOf(t).accent : dsOf(t).ink3,
            fontSize: 22,
            fontWeight: 600,
          })}
        >
          {initialsOf(p.user.fullName)}
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
            <Typography variant="h4" component="h1" sx={{ m: 0, minWidth: 0, overflowWrap: 'anywhere' }}>
              {p.user.fullName}
            </Typography>
            {p.self && <Chip size="small" label={translate('Siz')} />}
            <StatusBadge status={PERSON_STATE[p.state].status} label={translate(PERSON_STATE[p.state].label)} />
            {p.state === 'ACTIVE' && !p.shiftEnabled && <StatusBadge status="info" label={translate('Mesai kapalı')} />}
            {p.state === 'ACTIVE' && <NowBadge now={month.data?.now} />}
          </Stack>
          <Typography color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            <strong>{p.role.name}</strong>
            {' · '}
            {p.allBranches
              ? translate('Bütün şubeler')
              : [...(month.data?.person.units.length ? month.data.person.units.map((u) => u.label) : p.branches.map((b) => b.name)), ...regionLabels(p.regions)].join(', ') || translate('Şube atanmamış')}
          </Typography>
          <Typography variant="body2" sx={{ color: ds.ink3, mt: 0.25 }}>
            {[
              p.loginType === 'TILL' ? translate('Kasa personeli') : p.user.email,
              p.user.phone,
              p.state === 'DEPARTED'
                ? translate('{tarih} tarihinde ayrıldı', { tarih: p.leftOn ? fmtDate(p.leftOn) : '' }) + (p.leaveReason ? ` · ${translate(DEPARTURE_REASON_LABEL[p.leaveReason])}` : '') + (p.seniority ? ` · ${translate('{sure} çalıştı', { sure: p.seniority.text })}` : '')
                : p.hiredOn
                  ? translate('İşe giriş {tarih}', { tarih: fmtDate(p.hiredOn) }) + (p.seniority ? ` · ${translate('kıdem {sure}', { sure: p.seniority.text })}` : '')
                  : month.data
                    ? tenureText(month.data.person.memberSince, month.data.today)
                    : translate('İşe giriş tarihi girilmemiş'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
        </Box>
      </Stack>

      <Tabs
        value={current?.def.slug ?? false}
        onChange={(_, slug: string) => goTo(slug)}
        variant="scrollable"
        allowScrollButtonsMobile
        aria-label={translate('Personel kartı sekmeleri')}
        sx={{ mb: 2.5, borderBottom: '1px solid', borderColor: 'divider' }}
      >
        {tabs.map((t) => {
          const badge = t.state === 'open' ? t.def.badge?.(card.data) : undefined;
          return (
            <Tab
              key={t.def.key}
              value={t.def.slug}
              label={
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <span>{translate(t.def.label)}</span>
                  {t.state === 'locked' && <LockIcon sx={{ fontSize: 14 }} titleAccess={translate('Modül kapalı')} />}
                  {badge && (
                    <Box component="span" sx={{ fontSize: 11, fontWeight: 700, lineHeight: '18px', minWidth: 18, px: 0.5, borderRadius: '6px', bgcolor: ds.warnSoft, color: ds.warn, textAlign: 'center' }}>
                      {badge}
                    </Box>
                  )}
                </Stack>
              }
            />
          );
        })}
      </Tabs>

      <Box role="tabpanel" aria-label={current ? translate(current.def.label) : undefined}>
        {current &&
          (current.state === 'locked' ? (
            <LockedTab module={current.module} canManage={can(access, 'ACCOUNT_MANAGE')} />
          ) : (
            Current && (
              <Suspense fallback={<Loading />}>
                <Current key={`${id}-${current.def.key}`} id={id} card={card.data} goTo={goTo} />
              </Suspense>
            )
          ))}
      </Box>
    </>
  );
}
