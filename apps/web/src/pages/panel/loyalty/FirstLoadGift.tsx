/** Karta ilk bakiye yüklemesinde hediye ürün: hangi hediye, en az ne kadar yükleyince. */
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { t } from '../../../i18n';
import { parseTl, tlText } from '../../../lib/corporate';
import { financeQs } from '../../../lib/finance';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { MoneyField } from '../finance/common';

export const FIRST_LOAD_KEY = 'loyalty-first-load-gift';
const PATH = '/loyalty/first-load-gift';
interface Settings {
  businessId: string;
  programSaved: boolean;
  programType: 'STAMP' | 'POINTS' | 'DISCOUNT' | null;
  giftProductId: string | null;
  minAmount: number;
  giftProducts: { id: string; name: string }[];
}

export function FirstLoadGiftCard({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const q = useAccountQuery<Settings>(FIRST_LOAD_KEY, `${PATH}${financeQs({ businessId })}`, true, [businessId]);
  // Bu ayarı bilmeyen sunucuda kart hiç görünmez.
  if (q.error) return q.error instanceof ApiError && q.error.status === 404 ? null : <ErrorAlert error={q.error} />;
  if (!q.data?.programSaved) return null;
  return <Form key={businessId} s={q.data} canEdit={canEdit} />;
}

function Form({ s, canEdit }: { s: Settings; canEdit: boolean }) {
  const [gift, setGift] = useState(s.giftProductId ?? '');
  const [min, setMin] = useState(s.minAmount ? tlText(s.minAmount) : '');
  const save = useAccountMutation((api, body: object) => api.put(PATH, body), [FIRST_LOAD_KEY]);
  const amount = gift ? parseTl(min) ?? 0 : 0;
  const bad = Number.isNaN(amount) || amount > 100_000_000;
  const lost = !!gift && !s.giftProducts.some((g) => g.id === gift);
  return (
    <SectionCard title={t('İlk yükleme hediyesi')} subtitle={t('Hediye kartına ilk kez para yükleyen üyeye bir kez hediye ürün kodu verilir. Üye, kartın telefon numarasından bulunur.')}>
      {s.programType === 'DISCOUNT' ? <Typography variant="body2" color="text.secondary">{t('Yüzde indirim programında hediye verilmez.')}</Typography> : (
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label={t('İlk yüklemede verilecek hediye')} value={gift} onChange={(e) => setGift(e.target.value)} disabled={!canEdit} sx={{ minWidth: 260 }}
              helperText={s.giftProducts.length ? t('Kasada okutulan teslim kodu, puan düşmez.') : t('Hediye kataloğunda ürün yok.')}>
              <MenuItem value="">{t('Hediye yok')}</MenuItem>
              {lost && <MenuItem value={gift}>{t('Katalogdan kaldırılmış hediye')}</MenuItem>}
              {s.giftProducts.map((g) => <MenuItem key={g.id} value={g.id}>{g.name}</MenuItem>)}
            </TextField>
            {gift && <MoneyField label={t('En az yükleme')} value={min} onChange={setMin} disabled={!canEdit} error={bad} helperText={t('Boş: her tutarda verilir.')} />}
          </Stack>
          {lost && <Alert severity="warning">{t('Seçili hediye katalogda olmadığı için verilmiyor. Başka bir hediye seçin.')}</Alert>}
          {gift && <Typography variant="body2" color="text.secondary">{t('İlk yükleme bu tutarın altındaysa sonraki yüklemede hediye verilmez. Yükleme geri alınırsa kullanılmamış kod iptal olur.')}</Typography>}
          {canEdit && (
            <Box>
              <Button variant="contained" disabled={bad || save.isPending} onClick={() => save.mutate({ businessId: s.businessId, giftProductId: gift || null, minAmount: amount })}>{t('Hediye ayarını kaydet')}</Button>
            </Box>
          )}
          <ErrorAlert error={save.error} />
          {save.isSuccess && <Alert severity="success">{t('Hediye ayarı kaydedildi.')}</Alert>}
        </Stack>
      )}
    </SectionCard>
  );
}
