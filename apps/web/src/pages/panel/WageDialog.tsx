/**
 * Bir kişinin ücret geçmişi ve yeni ücret girişi. Ücreti yalnızca
 * PAYROLL_VIEW izni olan görür, PAYROLL_MANAGE izni olan girer; hesap
 * sahibi dışında kimse kendi ücretini değiştiremez (sunucu da denetler).
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';

import type { PayRate, PayRateHistory, PayType } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { dayKey, fmtDate, fmtMoney } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccountMutation } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { t } from '../../i18n';

/** "33.750,50", "33750.5", "150" → TL sayısı; geçersizse null. */
export function parseTl(input: string): number | null {
  let s = input.trim().replace(/\s|₺|TL/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

export function rateText(r: PayRate): string {
  if (r.payType === 'HOURLY') return `Saatlik ${fmtMoney(r.amount)}`;
  return t('Aylık {tutar} · {monthlyHours} saat · saatlik {saatlik}', { tutar: fmtMoney(r.amount), monthlyHours: r.monthlyHours, saatlik: fmtMoney(r.hourlyCost) });
}

export function WageDialog({ membershipId, personName, onClose }: { membershipId: string; personName: string; onClose(): void }) {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const self = membershipId === access?.membershipId;
  const canManage = can(access, 'PAYROLL_MANAGE') && (!self || !!access?.role.isOwner);
  const history = useQuery({
    queryKey: ['payroll', accountId, 'history', membershipId],
    queryFn: () => api.get<PayRateHistory>(`/payroll/members/${membershipId}/rates`),
    enabled: !!accountId,
  });
  const [payType, setPayType] = useState<PayType>('HOURLY');
  const [amount, setAmount] = useState('');
  const [monthlyHours, setMonthlyHours] = useState('225');
  const [effectiveFrom, setEffectiveFrom] = useState(() => dayKey(new Date()));
  const [formError, setFormError] = useState<string | null>(null);
  const save = useAccountMutation<void>(
    (api) =>
      api.post(`/payroll/members/${membershipId}/rates`, {
        payType,
        amount: parseTl(amount),
        monthlyHours: payType === 'MONTHLY' ? Number(monthlyHours) : undefined,
        effectiveFrom,
      }),
    ['payroll', 'overview-daily'],
  );
  const remove = useAccountMutation<string>((api, id) => api.delete(`/payroll/rates/${id}`), ['payroll', 'overview-daily']);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (parseTl(amount) === null) return setFormError(t('Tutarı TL olarak girin, en fazla iki kuruş hanesi.'));
    const h = Number(monthlyHours);
    if (payType === 'MONTHLY' && (!Number.isInteger(h) || h < 1 || h > 744)) return setFormError(t('Aylık çalışma saati 1 ile 744 arasında olmalı.'));
    save.mutate(undefined, { onSuccess: () => setAmount('') });
  }

  const today = dayKey(new Date());

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{personName}{t(': ücret')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('İşverene toplam maliyeti girin (brüt ücret ve primler dahil). Personel maliyeti oranı bu tutarla hesaplanır. Ücreti yalnızca izni olanlar görür.')}
        </Typography>
        <ErrorAlert error={history.error ?? remove.error} />
        {history.isPending ? (
          <Loading />
        ) : history.data && history.data.rates.length > 0 ? (
          <List dense disablePadding sx={{ mb: 2 }} aria-label={t('Ücret geçmişi')}>
            {history.data.rates.map((r) => (
              <ListItem
                key={r.id}
                divider
                secondaryAction={
                  canManage && (
                    <Tooltip title={t('Kaydı sil')}>
                      <IconButton edge="end" aria-label={t('{fmtDate} ücretini sil', { fmtDate: fmtDate(r.effectiveFrom) })} onClick={() => remove.mutate(r.id)} disabled={remove.isPending}>
                        <DeleteIcon />
                      </IconButton>
                    </Tooltip>
                  )
                }
              >
                <ListItemText primary={rateText(r)} secondary={(r.effectiveFrom > today ? t('{tarih} gününden geçerli olacak', { tarih: fmtDate(r.effectiveFrom) }) : t('{tarih} gününden geçerli', { tarih: fmtDate(r.effectiveFrom) }))} />
              </ListItem>
            ))}
          </List>
        ) : (
          <Typography sx={{ mb: 2 }}>{t('Henüz ücret girilmemiş.')}</Typography>
        )}
        {canManage && (
          <Box component="form" id="wage-form" onSubmit={submit} noValidate>
            <Typography variant="subtitle2" gutterBottom>
              {t('Yeni ücret')}
            </Typography>
            {formError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {formError}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
            <Stack spacing={2}>
              <TextField select label={t('Ücret tipi')} value={payType} onChange={(e) => setPayType(e.target.value as PayType)}>
                <MenuItem value="HOURLY">{t('Saatlik')}</MenuItem>
                <MenuItem value="MONTHLY">{t('Aylık')}</MenuItem>
              </TextField>
              <TextField label={payType === 'HOURLY' ? t('Saatlik tutar (TL)') : t('Aylık tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required />
              {payType === 'MONTHLY' && (
                <TextField
                  label={t('Aylık çalışma saati')}
                  type="number"
                  value={monthlyHours}
                  onChange={(e) => setMonthlyHours(e.target.value)}
                  helperText={t('Saatlik maliyet bu saate bölünerek bulunur. Haftada 45 saat için 225.')}
                />
              )}
              <TextField
                type="date"
                label={t('Geçerlilik başlangıcı')}
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
                helperText={t('Aynı gün için girilmiş ücret varsa yerine geçer.')}
              />
            </Stack>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
        {canManage && (
          <Button type="submit" form="wage-form" variant="contained" disabled={save.isPending}>
            {t('Ücreti kaydet')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
