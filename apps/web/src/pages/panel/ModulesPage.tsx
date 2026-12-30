import ExtensionIcon from '@mui/icons-material/Extension';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { Alert, Box, Button, Card, CardContent, Chip, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { BranchModulePolicy, matchesModule } from './BranchModulePolicy';
import { hasBranches } from '../../lib/businessModel';
import type { AccountModule } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtMoney, fmtMoneyWhole } from '../../lib/format';
import { categoryOfSlug, isStandardModule, MODULE_CATEGORIES, MODULE_LABEL, type ModuleKey } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { useModules } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { dateFormat, t as translate, tx } from '../../i18n';
import { rich, slot } from './richText';

/** Abonelik sayfası; modül anahtarıyla gelince o modül seçili başlar. */
export const BILLING_PATH = '/panel/abonelik';

const OFF_TEXT: Record<string, string> = {
  SALES:
    tx('Bu modülün ekranları menüden kalkar, kasa bağlantıları satış göndermeyi durdurur, ciro uyarıları gitmez. Satış verileri silinmez; modülü yeniden açınca kaldığı yerden görünür.'),
  POS: tx('Satış ekranı, masalar, ödeme ve kasa kapanır; bağlı terminaller satış yapamaz. Adisyonlar ve satış kayıtları silinmez; modülü yeniden açınca kaldığı yerden görünür.'),
  QR: tx('Müşteriler QR menüyü açamaz, kiosktan ve telefondan sipariş verilemez. Menü görünümü, masa kodları ve raporlar silinmez.'),
  CHANNELS: tx('Yemek platformlarından yeni sipariş alınmaz. Kendi paket servisiniz çalışmayı sürdürür; bağlantı ayarları ve eski siparişler silinmez.'),
  RESERVATION: tx('Yeni rezervasyon açılamaz ve rezervasyon listesi görünmez. Kayıtlı rezervasyonlar silinmez.'),
  BONUS: tx('Prim ve hedef ekranları menüden kalkar, personel Primim ekranını göremez. Kurallar ve geçmiş hakedişler silinmez.'),
  POS_HUB: tx('Kasa bağlantıları satış çekmeyi durdurur. Eşlemeler ve geçmiş kayıtlar silinmez.'),
  FINANCE:
    tx('Gider, sabit maliyet ve kasa kapanışı ekranları menüden kalkar; eksik gün sonu hatırlatması ve gün sonu e-postası gitmez. Kayıtlar silinmez; modülü yeniden açınca kaldığı yerden görünür.'),
  STOCK:
    tx('Stok ekranları menüden kalkar, kritik stok bildirimi gitmez. Ürün kartları, depo bakiyeleri ve hareket geçmişi silinmez; modülü yeniden açınca kaldığı yerden görünür.'),
  LOYALTY:
    tx('Sadakat ekranları menüden kalkar, satışlardan puan kazanımı durur. Üyeler, bakiyeler ve hareket geçmişi silinmez; modülü yeniden açınca kaldığı yerden görünür.'),
  API_ACCESS:
    tx('Veri API\'si anahtarlarıyla yapılan istekler reddedilir (MODULE_DISABLED) ve API sayfası menüden kalkar. Anahtarlar ve kullanım kayıtları silinmez; modülü yeniden açınca anahtarlar yeniden çalışır. Kasa anahtarlarıyla satış gönderme bu modüle bağlı değildir.'),
};

type Status = { label: string; color: 'success' | 'info' | 'default' | 'warning' };

/** Modülün hesaptaki durumu: satın alındı mı, denemede mi, paket dışı mı. */
export function moduleStatus(m: AccountModule): Status {
  // Eski sunucu bu alanları göndermez: o zaman her modül açılabilir sayılır.
  const available = m.available ?? true;
  if (!available) return { label: translate('Paketinizde yok'), color: 'default' };
  if (isStandardModule(m)) return { label: translate('Standart abonelikte'), color: 'success' };
  if (m.basis === 'SUBSCRIPTION' || m.purchased) return { label: translate('Aboneliğinizde'), color: 'success' };
  if (m.basis === 'TRIAL') return { label: translate('Denemede açık'), color: 'info' };
  return { label: m.enabled ? translate('Açık|anahtar') : translate('Kapalı|anahtar'), color: m.enabled ? 'success' : 'default' };
}

const label = (key: string) => translate(MODULE_LABEL[key as ModuleKey] ?? key);

/**
 * Ayarlar > Modüller: işletmenin kullanacağı isteğe bağlı özellikler.
 * Modüller ücretlidir: abonelikte yalnızca satın alınanlar açılabilir;
 * deneme süresinde hepsi denenebilir. Açıp kapatmak hesap ayarlarını yönetme
 * iznini ister. Değişince menüler ve bütün ekranlar yeniden yüklenir.
 */
export function ModulesPage() {
  const { data: access } = useAccess();
  const { accountId, view } = useSession();
  const [params] = useSearchParams();
  const [scope, setScope] = useState<'account' | 'branch'>(params.get('sube') ? 'branch' : 'account');
  const [locked, setLocked] = useState(false);
  const manage = can(access, 'ACCOUNT_MANAGE') && !view;
  // Tek işletmede şube ayarı yoktur: hesap geneli o tek şubedir.
  const branchScope = manage && hasBranches(access);
  return (
    <>
      <PageHeader title={translate('Modüller')} subtitle={hasBranches(access) ? translate('Hesap genelindeki modülleri yönetin veya seçtiğiniz şubelerde kullanımı sınırlayın.') : translate('İşletmenizde kullanacağınız modülleri yönetin.')}
        action={manage && <Button component={RouterLink} to="/panel/market" variant="outlined">{translate('Marketi aç')}</Button>} />
      {branchScope && (
        <Tabs data-tour="c-moduller-kapsam" aria-label={translate('Modül kapsamı')} value={scope} onChange={(_, value) => setScope(value)}
          sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tab value="account" label={translate('Hesap geneli')} disabled={locked} />
          <Tab value="branch" label={translate('Şube ayarları')} />
        </Tabs>
      )}
      {branchScope && scope === 'branch'
        ? <BranchModulePolicy key={accountId} lockScope={setLocked} />
        : <AccountModules />}
    </>
  );
}

function AccountModules() {
  const { data: access } = useAccess();
  const modules = useModules();
  const { api, view } = useSession();
  const [term, setTerm] = useState('');
  const qc = useQueryClient();
  const [confirmOff, setConfirmOff] = useState<AccountModule | null>(null);
  const canManage = !view && can(access, 'ACCOUNT_MANAGE');
  const isOwner = !!access?.role.isOwner;
  // Menüdeki "Paketinizde yok · Ekle" buraya ?modul=<anahtar> ile gelir.
  const [search, setSearch] = useSearchParams();
  const wanted = search.get('modul');
  // Kategori süzgeci adres çubuğunda durur (57. aşama): ?kategori=satis
  const category = categoryOfSlug(search.get('kategori'));
  const pickCategory = (slug: string | null) =>
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (slug) next.set('kategori', slug);
        else next.delete('kategori');
        return next;
      },
      { replace: true },
    );
  const wantedRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    wantedRef.current?.scrollIntoView?.({ block: 'center' });
  }, [modules.data]);

  const toggle = useMutation({
    mutationFn: (v: { key: string; enabled: boolean }) => api.put<AccountModule[]>(`/modules/${v.key}`, { enabled: v.enabled }),
    // Modül izinleri, menü ve ekranları değiştirir: hepsi yenilensin.
    onSuccess: async () => {
      setConfirmOff(null);
      await qc.invalidateQueries();
    },
  });

  const change = (m: AccountModule, enabled: boolean) => {
    if (!enabled) setConfirmOff(m);
    else toggle.mutate({ key: m.key, enabled: true });
  };

  const all = modules.data ?? [];
  const trial = all.some((m) => m.basis === 'TRIAL');
  const subscribed = all.some((m) => !isStandardModule(m) && m.basis === 'SUBSCRIPTION');
  const counts = MODULE_CATEGORIES.map((c) => ({ ...c, count: all.filter((m) => m.category === c.key).length })).filter((c) => c.count > 0);
  const list = all.filter(m => (!category || m.category === category.key) &&
    matchesModule(term, m.label, m.key, m.description, m.categoryLabel ?? ''));

  return (
    <>
      <TextField data-tour="c-moduller-ara" size="small" fullWidth label={translate('Modül ara')} value={term} onChange={e => setTerm(e.target.value)} sx={{ mb: 2 }} />
      {trial && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Deneme süresince bütün modülleri ücretsiz deneyebilirsiniz. Abone olurken hangilerini tutacağınızı seçersiniz; seçmedikleriniz kilitlenir, ayarları silinmez.')}
        </Alert>
      )}
      <ErrorAlert error={modules.error ?? (confirmOff ? null : toggle.error)} />
      {counts.length > 1 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Kategoriler')} data-tour="c-moduller-kategori">
          <Chip label={translate('Hepsi ({n})', { n: all.length })} color={category ? 'default' : 'primary'} variant={category ? 'outlined' : 'filled'} aria-pressed={!category} onClick={() => pickCategory(null)} />
          {counts.map((c) => {
            const active = category?.key === c.key;
            return <Chip key={c.key} label={`${translate(c.label)} (${c.count})`} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'} aria-pressed={active} onClick={() => pickCategory(c.slug)} />;
          })}
        </Stack>
      )}
      {modules.isPending ? (
        <Loading />
      ) : !all.length ? (
        <EmptyState title={translate('Açılabilecek modül yok')} />
      ) : !list.length ? (
        <EmptyState
          title={term ? translate('Aramaya uygun modül yok.') : (category ? translate('{kategori} kategorisinde modül yok', { kategori: category.label }) : translate('Bu kategoride modül yok'))}
          action={
            <Button variant="outlined" onClick={() => { setTerm(''); pickCategory(null); }}>
              {translate('Bütün modülleri göster')}
            </Button>
          }
        />
      ) : (
        <Stack spacing={2}>
          {list.map((m) => {
            const available = m.available ?? true;
            const st = moduleStatus(m);
            const highlighted = m.key === wanted && !m.enabled;
            const missing = (m.requires ?? []).filter((r) => !all.find((x) => x.key === r)?.enabled);
            return (
              <Card
                key={m.key}
                ref={m.key === wanted ? wantedRef : undefined}
                data-wanted={highlighted ? 'true' : undefined}
                sx={highlighted ? { borderColor: 'info.main', boxShadow: (t) => `0 0 0 1px ${t.palette.info.main}` } : undefined}
              >
                <CardContent>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
                    <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
                      {available ? (
                        <ExtensionIcon color={m.enabled ? 'primary' : 'disabled'} sx={{ mt: 0.5 }} />
                      ) : (
                        <LockOutlinedIcon color="disabled" sx={{ mt: 0.5 }} />
                      )}
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography variant="h6" component="h2">
                            {m.label}
                          </Typography>
                          <Chip size="small" color={st.color} label={st.label} />
                        </Stack>
                        {m.categoryLabel && (
                          <Typography variant="caption" color="text.secondary" component="div">
                            {m.categoryLabel}
                          </Typography>
                        )}
                        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                          {m.description}
                        </Typography>
                        {!isStandardModule(m) && typeof m.monthlyPerBranchKurus === 'number' && (
                          <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>
                            {translate('Şube başına aylık {tutar} + KDV', { tutar: (m.monthlyPerBranchKurus % 100 ? fmtMoney : fmtMoneyWhole)(m.monthlyPerBranchKurus) })}
                          </Typography>
                        )}
                        {!!m.requires?.length && (
                          <Typography variant="body2" color={missing.length ? 'warning.main' : 'text.secondary'} sx={{ mt: 0.5 }}>
                            {translate('{moduller} modülüyle birlikte çalışır.', { moduller: m.requires.map(label).join(', ') })}
                          </Typography>
                        )}
                        {!available && m.switchedOn && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            {translate('Ayarlarınız saklı; modülü aboneliğe ekleyince kaldığı yerden açılır.')}
                          </Typography>
                        )}
                        {highlighted && (
                          <Typography variant="body2" sx={{ mt: 1, color: 'info.main', fontWeight: 500 }}>
                            {translate('Menüden seçtiğiniz ekranlar bu modülle açılır.')}
                          </Typography>
                        )}
                        {m.updatedAt && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                            {translate('Son değişiklik: {zaman}', { zaman: dateFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(m.updatedAt)) })}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                    {available ? (
                      <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
                        <Switch
                          checked={m.enabled}
                          disabled={!canManage || toggle.isPending}
                          onChange={(e) => change(m, e.target.checked)}
                          slotProps={{ input: { 'aria-label': translate('{modul} modülü', { modul: m.label }) } }}
                        />
                        <Typography aria-hidden>{m.enabled ? translate('Açık|anahtar') : translate('Kapalı|anahtar')}</Typography>
                      </Stack>
                    ) : m.open === false ? (
                      <Typography variant="body2">{translate('Yeni satışlara kapalı')}</Typography>
                    ) : isOwner ? (
                      <Button variant="contained" component={RouterLink} to={`${BILLING_PATH}?modul=${m.key}`} sx={{ flexShrink: 0 }}>
                        {translate('Aboneliğe ekle')}
                      </Button>
                    ) : (
                      <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, maxWidth: 200 }}>
                        {translate('Hesap sahibi abonelikten ekleyebilir.')}
                      </Typography>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            );
          })}
          {subscribed && isOwner && (
            <Typography color="text.secondary">
              {rich(translate('Aboneliğinizdeki modülleri {sayfa} sayfasından değiştirebilirsiniz. Eklenen modül hemen açılır; çıkarılan modül dönem sonuna kadar çalışır.', { sayfa: slot('sayfa') }), {
                sayfa: (
                  <Box component={RouterLink} to={BILLING_PATH} sx={{ color: 'primary.main' }}>
                    {translate('Abonelik')}
                  </Box>
                ),
              })}
            </Typography>
          )}
          {!canManage && (
            <Typography color="text.secondary">{translate('Modülleri yalnızca hesap ayarlarını yönetebilen kişiler açıp kapatabilir.')}</Typography>
          )}
        </Stack>
      )}
      <ConfirmDialog
        open={!!confirmOff}
        title={translate('{modul} modülü kapatılsın mı?', { modul: confirmOff?.label ?? '' })}
        text={(confirmOff && OFF_TEXT[confirmOff.key] ? translate(OFF_TEXT[confirmOff.key]) : null) ?? translate('Bu modülün ekranları menüden kalkar. Kayıtlı veriler silinmez; yeniden açınca kaldığı yerden görünür.')}
        confirmLabel={translate('Kapat')}
        danger
        busy={toggle.isPending}
        error={toggle.error}
        onConfirm={() => confirmOff && toggle.mutate({ key: confirmOff.key, enabled: false })}
        onClose={() => {
          setConfirmOff(null);
          toggle.reset();
        }}
      />
    </>
  );
}
