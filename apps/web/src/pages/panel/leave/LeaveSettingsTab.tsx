import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Grid, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { LeavePolicy, LeaveSettings, LeaveTypeSetting } from '../../../api/leaveTerms';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { LEAVE_KEYS, useLeaveSettings } from '../../../lib/leaveTerms';
import { useAccountMutation } from '../../../lib/queries';
import { Row, SimpleTable } from '../SalesInsights';
import { t as translate } from '../../../i18n';

/** İzin türleri (ücretli / ücretsiz, bakiyeden düşer, talep edilebilir) ve izin hakkı varsayılanları (P31, P29). */
export function LeaveSettingsTab() {
  const settings = useLeaveSettings();
  if (settings.isPending) return <Loading />;
  if (settings.error) return <ErrorAlert error={settings.error} />;
  return <SettingsForm key={JSON.stringify(settings.data)} data={settings.data!} />;
}

type TypeRow = Pick<LeaveTypeSetting, 'type' | 'label' | 'paid' | 'deductsBalance' | 'requestable'>;

function SettingsForm({ data }: { data: LeaveSettings }) {
  const [types, setTypes] = useState<TypeRow[]>(data.types.map(({ type, label, paid, deductsBalance, requestable }) => ({ type, label, paid, deductsBalance, requestable })));
  const [policy, setPolicy] = useState<LeavePolicy>(data.policy);
  const [reason, setReason] = useState(data.rejectReasonRequired ?? false);
  const [saved, setSaved] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/leave-settings', body), [...LEAVE_KEYS, 'leave-settings']);
  const ro = !data.canEdit;
  const setType = (i: number, patch: Partial<TypeRow>) => {
    setSaved(false);
    setTypes(types.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  };
  const num = (k: keyof LeavePolicy, label: string, help?: string, min = 0, max = 365) => (
    <TextField
      type="number"
      size="small"
      label={label}
      helperText={help}
      value={policy[k] ?? ''}
      disabled={ro}
      onChange={(e) => {
        setSaved(false);
        setPolicy({ ...policy, [k]: e.target.value === '' ? null : Number(e.target.value) });
      }}
      slotProps={{ htmlInput: { min, max } }}
      fullWidth
    />
  );
  const submit = () =>
    save.mutate(
      { types: types.map(({ type, paid, deductsBalance, requestable }) => ({ type, paid, deductsBalance, requestable })), policy: { ...policy, maxCarryDays: policy.maxCarryDays ?? undefined }, ...(data.rejectReasonRequired !== undefined ? { rejectReasonRequired: reason } : {}) },
      { onSuccess: () => setSaved(true) },
    );
  return (
    <Stack spacing={2}>
      <Alert severity="info">{data.legalNote}</Alert>
      {ro && <Alert severity="warning">{translate('Bu ayarlar bütün hesap için geçerlidir; yalnızca hesap kapsamında izin yönetme yetkisi olan değiştirebilir.')}</Alert>}
      <ErrorAlert error={save.error} />
      {saved && <Alert severity="success">{translate('Ayarlar kaydedildi. Yeni hesaplar bundan sonraki bakiye ve puantajda geçerlidir.')}</Alert>}
      <SimpleTable label={translate('İzin türleri')} head={[translate('İzin türü'), translate('Ücretli'), translate('Bakiyeden düşer'), translate('Personel talep edebilir')]}>
        {types.map((t, i) => (
          <Row
            key={t.type}
            cells={[
              t.label,
              <Switch key="p" checked={t.paid} disabled={ro} onChange={(e) => setType(i, { paid: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{label} ücretli', { label: t.label }) } }} />,
              <Switch key="d" checked={t.deductsBalance} disabled={ro} onChange={(e) => setType(i, { deductsBalance: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{label} bakiyeden düşer', { label: t.label }) } }} />,
              <Switch key="r" checked={t.requestable} disabled={ro} onChange={(e) => setType(i, { requestable: e.target.checked })} slotProps={{ input: { 'aria-label': translate('{label} talep edilebilir', { label: t.label }) } }} />,
            ]}
          />
        ))}
      </SimpleTable>
      <Typography variant="body2" color="text.secondary">
        {translate('Ücretli izin günü puantajda ve ücret tahmininde ücretli gün sayılır. Varsayılan: yıllık ve mazeret izni ücretli; hastalık izni (raporlu günlerde ödeme SGK\'dan gelir), ücretsiz izin ve diğer ücretsiz.')}
      </Typography>
      <Card>
        <CardContent>
          <Typography fontWeight={700} sx={{ mb: 1.5 }}>
            {translate('Yıllık izin hakkı (kıdeme göre, iş günü)')}
          </Typography>
          <Grid container spacing={1.5}>
            <Grid size={{ xs: 6, md: 3 }}>{num('daysTier1', translate('1-5 yıl'), translate('varsayılan 14'))}</Grid>
            <Grid size={{ xs: 6, md: 3 }}>{num('daysTier2', translate('5-15 yıl'), translate('varsayılan 20'))}</Grid>
            <Grid size={{ xs: 6, md: 3 }}>{num('daysTier3', translate('15 yıl ve üstü'), translate('varsayılan 26'))}</Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>{num('minDaysYoungOld', translate('18 yaş altı / 50 yaş üstü en az'), translate('varsayılan 20'))}</Grid>
            <Grid size={{ xs: 12, md: 6 }}>{num('maxCarryDays', translate('Sonraki yıla devreden en fazla gün'), translate('boş: sınır yok'))}</Grid>
          </Grid>
          <Stack sx={{ mt: 1 }}>
            <FormControlLabel
              control={<Checkbox checked={policy.waitFirstYear} disabled={ro} onChange={(e) => { setSaved(false); setPolicy({ ...policy, waitFirstYear: e.target.checked }); }} />}
              label={translate('İlk yıl dolmadan yıllık izin hakkı doğmaz')}
            />
            <FormControlLabel
              control={<Checkbox checked={policy.excludeHolidays} disabled={ro} onChange={(e) => { setSaved(false); setPolicy({ ...policy, excludeHolidays: e.target.checked }); }} />}
              label={translate('Resmi tatiller izin süresinden sayılmaz')}
            />
          </Stack>
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <Typography fontWeight={700} sx={{ mb: 0.5 }}>
            {translate('Varsayılan çalışma koşulu')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {translate('Kişi kartında kendi koşulu girilmemiş herkese uygulanır.')}
          </Typography>
          <Grid container spacing={1.5}>
            <Grid size={{ xs: 6, md: 3 }}>{num('defaultWeeklyDays', translate('Haftalık çalışma günü'), undefined, 1, 7)}</Grid>
            <Grid size={{ xs: 6, md: 3 }}>{num('defaultDailyMinutes', translate('Günlük çalışma (dakika)'), translate('450 = 7,5 saat'), 30, 1440)}</Grid>
          </Grid>
          <FormControlLabel
            sx={{ mt: 1 }}
            control={<Checkbox checked={policy.defaultPaidWeeklyOff} disabled={ro} onChange={(e) => { setSaved(false); setPolicy({ ...policy, defaultPaidWeeklyOff: e.target.checked }); }} />}
            label={translate('Hafta tatili ücretli')}
          />
        </CardContent>
      </Card>
      {data.rejectReasonRequired !== undefined && (
        <Card>
          <CardContent>
            <FormControlLabel
              control={<Switch checked={reason} disabled={ro} onChange={(e) => { setSaved(false); setReason(e.target.checked); }} />}
              label={translate('İzin reddedilirken neden yazmak zorunlu')}
            />
            <Typography variant="body2" color="text.secondary">
              {translate('Neden, kişinin bildiriminde görünür.')}
            </Typography>
          </CardContent>
        </Card>
      )}
      {!ro && (
        <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
          <Button color="inherit" onClick={() => setConfirmReset(true)} disabled={save.isPending || (!data.policyCustomized && !data.types.some((t) => t.customized))}>
            {translate('Varsayılana dön')}
          </Button>
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            {translate('Kaydet')}
          </Button>
        </Box>
      )}
      <ConfirmDialog
        open={confirmReset}
        title={translate('Varsayılan ayarlara dönülsün mü?')}
        text={translate('İzin türleri ve izin hakkı ayarları ilk hâline döner. Kişilere tek tek girilen çalışma koşulları ve bakiye düzeltmeleri değişmez.')}
        confirmLabel={translate('Varsayılana dön')}
        busy={save.isPending}
        error={save.error}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => save.mutate({ reset: true }, { onSuccess: () => setConfirmReset(false) })}
      />
    </Stack>
  );
}
