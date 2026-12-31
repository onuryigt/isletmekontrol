/**
 * Ürün maliyeti neden değişti: malzemelerin alış fiyatı ile reçete değişikliğinin
 * payı (docs/sozlesme/urun-maliyeti-neden-degisti.md). Payların toplamı farktır.
 */
import { MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../../components/WhyDialog';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { fmtUnitCost, productPath } from '../../../lib/stock';
import { useCostWhy } from '../../../lib/stock2';
import { signedMoney } from '../../../lib/why';

const DAYS = [30, 90, 180, 365];
/** Maliyetin artması kötüdür: işaretin rengi cironunkinin tersidir. */
const tone = (n: number) => (n > 0 ? 'error.main' : n < 0 ? 'success.main' : undefined);

export function CostWhyDialog({ recipeId, name, onClose }: { recipeId: string; name: string; onClose(): void }) {
  const [days, setDays] = useState(90);
  const q = useCostWhy(recipeId, days);
  const d = q.data;
  return (
    <WhyDialog title={t('{urun}: maliyet neden değişti?', { urun: name })} error={q.error} retry={() => void q.refetch()} onClose={onClose}>
      {d && (
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField select label={t('Dönem')} value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ maxWidth: 240 }}>
            {DAYS.map((n) => <MenuItem key={n} value={n}>{t('Son {n} gün', { n })}</MenuItem>)}
          </TextField>
          {d.status === 'NO_HISTORY' ? (
            <Typography color="text.secondary">{t('Bu ürünün maliyeti henüz tam hesaplanmamış; kıyaslanacak eski maliyet yok.')}</Typography>
          ) : d.status === 'INCOMPLETE' ? (
            <Typography color="text.secondary">{t('Alış fiyatı olmayan malzeme var, bugünkü maliyet eksik: {liste}.', { liste: d.missing.join(', ') })}</Typography>
          ) : (
            <>
              {d.short && <Typography variant="body2" color="text.secondary">{t('Maliyet geçmişi {gun} tarihinde başlıyor.', { gun: fmtDate(d.from) })}</Typography>}
              <WhySection label={t('Hesap')}>
                <WhyRow label={t('{gun} günündeki maliyet', { gun: fmtDate(d.from) })} value={fmtMoney(d.before ?? 0)} />
                {d.ingredients.map((i) => (
                  <WhyRow
                    key={i.productId}
                    label={i.name}
                    to={productPath(i.productId)}
                    note={t('{eski} idi, {yeni} oldu', { eski: `${fmtUnitCost(i.before)}/${i.unit}`, yeni: `${fmtUnitCost(i.after)}/${i.unit}` })}
                    value={signedMoney(i.effect)}
                    tone={tone(i.effect)}
                  />
                ))}
                {d.recipe !== 0 && (
                  <WhyRow
                    label={d.recipeChanges.length ? t('Reçete değişikliği') : t('Öteki')}
                    note={d.recipeChanges.length ? undefined : t('Geriye tarihli alış, iptal edilen kayıt ya da ek maliyet olabilir.')}
                    value={signedMoney(d.recipe)}
                    tone={tone(d.recipe)}
                  />
                )}
                <WhyRow strong label={t('Bugünkü maliyet')} note={d.change ? t('Fark {tutar}', { tutar: signedMoney(d.change) }) : t('Fark yok')} value={fmtMoney(d.now ?? 0)} />
              </WhySection>
              {d.recipeChanges.length > 0 && (
                <WhySection title={t('Reçetede ne değişti')}>
                  <WhyReasons none="" items={d.recipeChanges.map((c) => <WhyReason key={c.at} text={[fmtDate(c.at), c.text].filter(Boolean).join(' · ')} />)} />
                </WhySection>
              )}
            </>
          )}
        </Stack>
      )}
    </WhyDialog>
  );
}
