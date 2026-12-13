import ExtensionIcon from '@mui/icons-material/Extension';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { Alert, Box, Button, Card, CardContent, Chip, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { AccountModule } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtMoneyWhole } from '../../lib/format';
import { MODULE_LABEL, type ModuleKey } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { useModules } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';

/** Abonelik sayfası; modül anahtarıyla gelince o modül seçili başlar. */
export const BILLING_PATH = '/panel/abonelik';

const OFF_TEXT: Record<string, string> = {
  SALES:
    'Bu modülün ekranları menüden kalkar, kasa bağlantıları satış göndermeyi durdurur, ciro uyarıları gitmez. Satış verileri silinmez; modülü yeniden açınca kaldığı yerden görünür.',
  BONUS: 'Prim ve hedef ekranları menüden kalkar, personel Primim ekranını göremez. Kurallar ve geçmiş hakedişler silinmez.',
  POS_HUB: 'Kasa bağlantıları satış çekmeyi durdurur. Eşlemeler ve geçmiş kayıtlar silinmez.',
  FINANCE:
    'Gider, sabit maliyet ve kasa kapanışı ekranları menüden kalkar; eksik gün sonu hatırlatması ve gün sonu e-postası gitmez. Kayıtlar silinmez; modülü yeniden açınca kaldığı yerden görünür.',
  STOCK:
    'Stok ekranları menüden kalkar, kritik stok bildirimi gitmez. Ürün kartları, depo bakiyeleri ve hareket geçmişi silinmez; modülü yeniden açınca kaldığı yerden görünür.',
  API_ACCESS:
    "Veri API'si anahtarlarıyla yapılan istekler reddedilir (MODULE_DISABLED) ve API sayfası menüden kalkar. Anahtarlar ve kullanım kayıtları silinmez; modülü yeniden açınca anahtarlar yeniden çalışır. Kasa anahtarlarıyla satış gönderme bu modüle bağlı değildir.",
};

type Status = { label: string; color: 'success' | 'info' | 'default' | 'warning' };

/** Modülün hesaptaki durumu: satın alındı mı, denemede mi, paket dışı mı. */
export function moduleStatus(m: AccountModule): Status {
  // Eski sunucu bu alanları göndermez: o zaman her modül açılabilir sayılır.
  const available = m.available ?? true;
  if (!available) return { label: 'Paketinizde yok', color: 'default' };
  if (m.basis === 'SUBSCRIPTION' || m.purchased) return { label: 'Aboneliğinizde', color: 'success' };
  if (m.basis === 'TRIAL') return { label: 'Denemede açık', color: 'info' };
  return { label: m.enabled ? 'Açık' : 'Kapalı', color: m.enabled ? 'success' : 'default' };
}

const label = (key: string) => MODULE_LABEL[key as ModuleKey] ?? key;

/**
 * Ayarlar > Modüller: işletmenin kullanacağı isteğe bağlı özellikler.
 * Modüller ücretlidir: abonelikte yalnızca satın alınanlar açılabilir;
 * deneme süresinde hepsi denenebilir. Açıp kapatmak hesap ayarlarını yönetme
 * iznini ister. Değişince menüler ve bütün ekranlar yeniden yüklenir.
 */
export function ModulesPage() {
  const { data: access } = useAccess();
  const modules = useModules();
  const { api } = useSession();
  const qc = useQueryClient();
  const [confirmOff, setConfirmOff] = useState<AccountModule | null>(null);
  const canManage = can(access, 'ACCOUNT_MANAGE');
  const isOwner = !!access?.role.isOwner;
  // Menüdeki "Paketinizde yok · Ekle" buraya ?modul=<anahtar> ile gelir.
  const [search] = useSearchParams();
  const wanted = search.get('modul');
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

  const list = modules.data ?? [];
  const trial = list.some((m) => m.basis === 'TRIAL');
  const subscribed = list.some((m) => m.basis === 'SUBSCRIPTION');

  return (
    <>
      <PageHeader title="Modüller" subtitle="Ayarlar › Modüller. İşletmenize göre ek özellikleri seçin; her modül şube başına ayrı ücretlendirilir." />
      {trial && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Deneme süresince bütün modülleri ücretsiz deneyebilirsiniz. Abone olurken hangilerini tutacağınızı seçersiniz; seçmedikleriniz kilitlenir, ayarları
          silinmez.
        </Alert>
      )}
      <ErrorAlert error={modules.error ?? (confirmOff ? null : toggle.error)} />
      {modules.isPending ? (
        <Loading />
      ) : !list.length ? (
        <EmptyState title="Açılabilecek modül yok" />
      ) : (
        <Stack spacing={2}>
          {list.map((m) => {
            const available = m.available ?? true;
            const st = moduleStatus(m);
            const highlighted = m.key === wanted && !m.enabled;
            const missing = (m.requires ?? []).filter((r) => !list.find((x) => x.key === r)?.enabled);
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
                        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                          {m.description}
                        </Typography>
                        {typeof m.monthlyPerBranchKurus === 'number' && (
                          <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>
                            Şube başına aylık {fmtMoneyWhole(m.monthlyPerBranchKurus)} + KDV
                          </Typography>
                        )}
                        {!!m.requires?.length && (
                          <Typography variant="body2" color={missing.length ? 'warning.main' : 'text.secondary'} sx={{ mt: 0.5 }}>
                            {m.requires.map(label).join(', ')} modülüyle birlikte çalışır.
                          </Typography>
                        )}
                        {!available && m.switchedOn && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            Ayarlarınız saklı; modülü aboneliğe ekleyince kaldığı yerden açılır.
                          </Typography>
                        )}
                        {highlighted && (
                          <Typography variant="body2" sx={{ mt: 1, color: 'info.main', fontWeight: 500 }}>
                            Menüden seçtiğiniz ekranlar bu modülle açılır.
                          </Typography>
                        )}
                        {m.updatedAt && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                            Son değişiklik: {new Date(m.updatedAt).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}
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
                          slotProps={{ input: { 'aria-label': `${m.label} modülü` } }}
                        />
                        <Typography aria-hidden>{m.enabled ? 'Açık' : 'Kapalı'}</Typography>
                      </Stack>
                    ) : isOwner ? (
                      <Button variant="contained" component={RouterLink} to={`${BILLING_PATH}?modul=${m.key}`} sx={{ flexShrink: 0 }}>
                        Aboneliğe ekle
                      </Button>
                    ) : (
                      <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, maxWidth: 200 }}>
                        Hesap sahibi abonelikten ekleyebilir.
                      </Typography>
                    )}
                  </Stack>
                </CardContent>
              </Card>
            );
          })}
          {subscribed && isOwner && (
            <Typography color="text.secondary">
              Aboneliğinizdeki modülleri{' '}
              <Box component={RouterLink} to={BILLING_PATH} sx={{ color: 'primary.main' }}>
                Abonelik
              </Box>{' '}
              sayfasından değiştirebilirsiniz. Eklenen modül hemen açılır; çıkarılan modül dönem sonuna kadar çalışır.
            </Typography>
          )}
          {!canManage && (
            <Typography color="text.secondary">Modülleri yalnızca hesap ayarlarını yönetebilen kişiler açıp kapatabilir.</Typography>
          )}
        </Stack>
      )}
      <ConfirmDialog
        open={!!confirmOff}
        title={`${confirmOff?.label ?? ''} modülü kapatılsın mı?`}
        text={(confirmOff && OFF_TEXT[confirmOff.key]) ?? 'Bu modülün ekranları menüden kalkar. Kayıtlı veriler silinmez; yeniden açınca kaldığı yerden görünür.'}
        confirmLabel="Kapat"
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
