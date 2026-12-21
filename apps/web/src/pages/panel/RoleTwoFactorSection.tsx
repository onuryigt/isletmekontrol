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
      label={`${r.name}: zorunlu`}
      sx={{ m: 0 }}
    />
  );
  const usage = (r: RoleTwoFactor) =>
    r.members === 0 ? 'Kimse yok' : r.required && r.enabled < r.members ? <StatusBadge status="behind" label={`${r.enabled}/${r.members} açtı, ${r.members - r.enabled} kişi giremiyor`} /> : `${r.enabled}/${r.members} kişi açtı`;

  return (
    <SectionCard
      title="İki adımlı doğrulama"
      subtitle="Zorunlu kıldığınız roldeki kişiler, telefonlarındaki doğrulayıcı uygulamayla iki adımlı doğrulamayı açmadan bu hesaba giremez. Kendi rolünüz için zorunlu kılmadan önce kendiniz açın (Hesabım > Güvenlik)."
    >
      <ErrorAlert error={set.error} />
      <ResponsiveTable
        label="Rollere göre iki adımlı doğrulama"
        rows={list}
        rowKey={(r) => r.roleId}
        loading={rows.isPending}
        error={rows.error}
        card={(r) => ({ title: r.name, fields: [{ label: 'Kullanım', value: usage(r) }], actions: toggle(r) })}
      >
        <TableContainer>
          <Table size="small" aria-label="Rollere göre iki adımlı doğrulama">
            <TableHead>
              <TableRow>
                <TableCell>Rol</TableCell>
                <TableCell>Kullanım</TableCell>
                <TableCell align="right">Zorunlu</TableCell>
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
                      slotProps={{ input: { 'aria-label': `${r.name} için zorunlu` } }}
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
