import ExtensionIcon from '@mui/icons-material/Extension';
import { Box, Card, CardContent, Chip, Stack, Switch, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { AccountModule } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can } from '../../lib/permissions';
import { useModules } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';

/**
 * Ayarlar > Modüller: işletmenin kullanacağı isteğe bağlı özellikler.
 * Açıp kapatmak hesap ayarlarını yönetme iznini ister. Değişince menüler ve
 * bütün ekranlar yeniden yüklenir.
 */
export function ModulesPage() {
  const { data: access } = useAccess();
  const modules = useModules();
  const { api } = useSession();
  const qc = useQueryClient();
  const [confirmOff, setConfirmOff] = useState<AccountModule | null>(null);
  const canManage = can(access, 'ACCOUNT_MANAGE');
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

  return (
    <>
      <PageHeader title="Modüller" subtitle="Ayarlar › Modüller. İşletmenizde kullanacağınız özellikleri açın ya da kapatın." />
      <ErrorAlert error={modules.error ?? (confirmOff ? null : toggle.error)} />
      {modules.isPending ? (
        <Loading />
      ) : !modules.data?.length ? (
        <EmptyState title="Açılabilecek modül yok" />
      ) : (
        <Stack spacing={2}>
          {modules.data.map((m) => (
            <Card
              key={m.key}
              ref={m.key === wanted ? wantedRef : undefined}
              data-wanted={m.key === wanted && !m.enabled ? 'true' : undefined}
              sx={m.key === wanted && !m.enabled ? { borderColor: 'info.main', boxShadow: (t) => `0 0 0 1px ${t.palette.info.main}` } : undefined}
            >
              <CardContent>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
                  <Stack direction="row" spacing={1.5} alignItems="flex-start">
                    <ExtensionIcon color={m.enabled ? 'primary' : 'disabled'} sx={{ mt: 0.5 }} />
                    <Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="h6" component="h2">
                          {m.label}
                        </Typography>
                        <Chip size="small" color={m.enabled ? 'success' : 'default'} label={m.enabled ? 'Açık' : 'Kapalı'} />
                      </Stack>
                      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                        {m.description}
                      </Typography>
                      {m.key === wanted && !m.enabled && (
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
                  <Stack direction="row" alignItems="center" spacing={0.5} sx={{ flexShrink: 0 }}>
                    <Switch
                      checked={m.enabled}
                      disabled={!canManage || toggle.isPending}
                      onChange={(e) => change(m, e.target.checked)}
                      slotProps={{ input: { 'aria-label': `${m.label} modülü` } }}
                    />
                    <Typography aria-hidden>{m.enabled ? 'Açık' : 'Kapalı'}</Typography>
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          ))}
          {!canManage && (
            <Typography color="text.secondary">Modülleri yalnızca hesap ayarlarını yönetebilen kişiler değiştirebilir.</Typography>
          )}
        </Stack>
      )}
      <ConfirmDialog
        open={!!confirmOff}
        title={`${confirmOff?.label ?? ''} modülü kapatılsın mı?`}
        text="Bu modülün ekranları menüden kalkar, kasa bağlantıları satış göndermeyi durdurur, ciro uyarıları gitmez. Satış verileri silinmez; modülü yeniden açınca kaldığı yerden görünür."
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
