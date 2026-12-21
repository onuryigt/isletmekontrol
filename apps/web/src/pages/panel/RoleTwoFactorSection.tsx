/**
 * u-merkez G10: hesap sahibi rol bazında iki adımlı doğrulamayı zorunlu kılar.
 * Zorunlu roldeki kişi kendi 2FA'sını açmadan hesabın hiçbir ekranına giremez
 * (sunucu `TWO_FACTOR_REQUIRED` ile reddeder). Kaç kişinin açtığı görünür.
 */
import { FormControlLabel, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from '@mui/material';

import { ErrorAlert } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../components/ui';
import { useAccountMutation, useAccountQuery } from '../../lib/queries';
import { t } from '../../i18n';

export interface RoleTwoFactor {
  roleId: string;
  name: string;
  isOwner: boolean;
  required: boolean;
  members: number;
  enabled: number;
}

export function RoleTwoFactorSection() {
  const rows = useAccountQuery<RoleTwoFactor[]>('roles-two-factor', '/roles/two-factor');
  const set = useAccountMutation<{ roleId: string; required: boolean }>((api, v) => api.put(`/roles/${v.roleId}/two-factor`, { required: v.required }), ['roles-two-factor']);
  const list = rows.data ?? [];
  const toggle = (r: RoleTwoFactor) => (
    <FormControlLabel
      control={<Switch checked={r.required} disabled={set.isPending} onChange={(e) => set.mutate({ roleId: r.roleId, required: e.target.checked })} />}
      label={t('{name}: zorunlu', { name: r.name })}
      sx={{ m: 0 }}
    />
  );
  const usage = (r: RoleTwoFactor) =>
    r.members === 0 ? t('Kimse yok') : r.required && r.enabled < r.members ? <StatusBadge status="behind" label={t('{enabled}/{members} açtı, {kalan} kişi giremiyor', { enabled: r.enabled, members: r.members, kalan: r.members - r.enabled })} /> : t('{enabled}/{members} kişi açtı', { enabled: r.enabled, members: r.members });

  return (
    <SectionCard
      title={t('İki adımlı doğrulama')}
      subtitle={t('Zorunlu kıldığınız roldeki kişiler, telefonlarındaki doğrulayıcı uygulamayla iki adımlı doğrulamayı açmadan bu hesaba giremez. Kendi rolünüz için zorunlu kılmadan önce kendiniz açın (Hesabım > Güvenlik).')}
    >
      <ErrorAlert error={set.error} />
      <ResponsiveTable
        label={t('Rollere göre iki adımlı doğrulama')}
        rows={list}
        rowKey={(r) => r.roleId}
        loading={rows.isPending}
        error={rows.error}
        card={(r) => ({ title: r.name, fields: [{ label: t('Kullanım'), value: usage(r) }], actions: toggle(r) })}
      >
        <TableContainer>
          <Table size="small" aria-label={t('Rollere göre iki adımlı doğrulama')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Rol')}</TableCell>
                <TableCell>{t('Kullanım')}</TableCell>
                <TableCell align="right">{t('Zorunlu')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.map((r) => (
                <TableRow key={r.roleId}>
                  <TableCell>{r.name}</TableCell>
                  <TableCell>{usage(r)}</TableCell>
                  <TableCell align="right">
                    <Switch
                      checked={r.required}
                      disabled={set.isPending}
                      onChange={(e) => set.mutate({ roleId: r.roleId, required: e.target.checked })}
                      slotProps={{ input: { 'aria-label': t('{name} için zorunlu', { name: r.name }) } }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
    </SectionCard>
  );
}
