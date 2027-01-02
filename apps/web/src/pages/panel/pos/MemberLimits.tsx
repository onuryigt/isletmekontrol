/** Kişiye özel limit: boş alan rolün limitini kullanır, dolu alan onun yerine geçer. */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { ErrorAlert, useSteadyClose } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { t as translate } from '../../../i18n';
import { fmtMoney, fmtNumber, fmtPct } from '../../../lib/format';
import { LIMIT_FIELDS, limitInput, limitValue, type OpsMemberLimit, type OpsRoleLimit, POS_OPS_INVALIDATE, type RoleLimitValues, UNIT_ADORN } from '../../../lib/posOps';
import { useAccountMutation } from '../../../lib/queries';

type Draft = Record<keyof RoleLimitValues, string>;
type Unit = (typeof LIMIT_FIELDS)[number]['unit'];

const shown = (unit: Unit, v: number) => (unit === 'money' ? fmtMoney(v) : unit === 'percent' ? fmtPct(v) : translate('{n} adet', { n: fmtNumber(v) }));
const draftOf = (m?: OpsMemberLimit) => Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, limitInput(f.unit, m?.limit?.[f.key] ?? null)])) as Draft;

export function MemberLimits({ businessId, members, roles }: { businessId: string; members: OpsMemberLimit[]; roles: OpsRoleLimit[] }) {
  const ds = useDs();
  // `null`: pencere kapalı, boş metin: kişi henüz seçilmedi.
  const [who, setWho] = useState<string | null>(null);
  const limited = members.filter((m) => m.limit);
  return (
    <SectionCard
      title={translate('Kişiye özel limitler')}
      subtitle={translate('Bir kişinin sınırını rolünden ayrı belirleyin; örneğin yeni başlayana daha düşük, kıdemliye daha yüksek. Boş bırakılan alan rolün limitini kullanır.')}
      action={members.length > limited.length ? <Button variant="outlined" onClick={() => setWho('')}>{translate('Kişiye limit koy')}</Button> : undefined}
    >
      {limited.length === 0 ? (
        <Typography sx={{ fontSize: 14, color: ds.ink3 }}>{members.length ? translate('Kişiye özel limit yok; herkes rolünün limitini kullanıyor.') : translate('Limit konabilecek kişi yok. Limit, satış yapan ama işlemleri onaylayamayan kişilere konur.')}</Typography>
      ) : (
        <Stack component="ul" aria-label={translate('Kişiye özel limitler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {limited.map((m, i) => (
            <Stack key={m.membershipId} component="li" direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ py: 1.25, borderTop: i ? `1px solid ${ds.line}` : 0 }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={600}>{m.name} <Box component="span" sx={{ fontWeight: 400, color: ds.ink3 }}>{m.roleName}</Box></Typography>
                <Typography sx={{ fontSize: 13, color: ds.ink2 }}>
                  {LIMIT_FIELDS.flatMap((f) => { const v = m.limit![f.key]; return v === null ? [] : [`${translate(f.label)}: ${shown(f.unit, v)}`]; }).join(' · ')}
                </Typography>
              </Box>
              <Button aria-label={translate('{ad}: limiti düzenle', { ad: m.name })} onClick={() => setWho(m.membershipId)}>{translate('Düzenle')}</Button>
            </Stack>
          ))}
        </Stack>
      )}
      {who !== null && <LimitDialog businessId={businessId} first={who} members={members} roles={roles} onClose={() => setWho(null)} />}
    </SectionCard>
  );
}

function LimitDialog({ businessId, first, members, roles, onClose }: { businessId: string; first: string; members: OpsMemberLimit[]; roles: OpsRoleLimit[]; onClose(): void }) {
  const [id, setId] = useState(first);
  const member = members.find((m) => m.membershipId === id);
  const [draft, setDraft] = useState<Draft>(() => draftOf(member));
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/member-limits', body), POS_OPS_INVALIDATE);
  const close = useSteadyClose(true, () => { if (!save.isPending) onClose(); });
  const role = roles.find((r) => r.roleId === member?.roleId);
  const had = !!member?.limit;
  const empty = LIMIT_FIELDS.every((f) => !draft[f.key].trim());
  const bad = LIMIT_FIELDS.some((f) => limitValue(f.unit, draft[f.key]) === undefined);
  const send = (values: Draft) => save.mutate({ businessId, membershipId: id, ...Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, limitValue(f.unit, values[f.key]) ?? null])) }, { onSuccess: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (member && !bad && !save.isPending && (had || !empty)) send(draft);
  };
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="kisi-limiti-baslik">
      <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
        <DialogTitle id="kisi-limiti-baslik">{first && member ? translate('{ad}: kişiye özel limit', { ad: member.name }) : translate('Kişiye limit koy')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {!first && (
              <TextField select required label={translate('Kişi')} value={id} disabled={save.isPending} onChange={(e) => setId(e.target.value)}>
                {members.filter((m) => !m.limit).map((m) => <MenuItem key={m.membershipId} value={m.membershipId}>{m.name} · {m.roleName}</MenuItem>)}
              </TextField>
            )}
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              {LIMIT_FIELDS.map((f) => {
                const of = role?.[f.key] ?? null;
                const wrong = limitValue(f.unit, draft[f.key]) === undefined;
                return (
                  <TextField
                    key={f.key}
                    label={translate(f.label)}
                    value={draft[f.key]}
                    disabled={!member || save.isPending}
                    error={wrong}
                    helperText={wrong ? (f.unit === 'money' ? translate('TL, ör. 250') : f.unit === 'percent' ? translate('0-100 arası tam sayı') : translate('tam sayı')) : member ? (of === null ? translate('Rolde sınır yok') : translate('Rolde {deger}', { deger: shown(f.unit, of) })) : ' '}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    slotProps={{ htmlInput: { inputMode: f.unit === 'money' ? 'decimal' : 'numeric', maxLength: 12 }, input: { endAdornment: <InputAdornment position="end">{f.unit === 'count' ? translate('adet') : UNIT_ADORN[f.unit]}</InputAdornment> } }}
                  />
                );
              })}
            </Box>
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          {had && <Button color="error" disabled={save.isPending} onClick={() => send(draftOf())} sx={{ mr: 'auto' }}>{translate('Kişiye özel limiti kaldır')}</Button>}
          <Button disabled={save.isPending} onClick={onClose}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!member || bad || save.isPending || (!had && empty)}>{translate('Kaydet')}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
