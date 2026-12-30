/**
 * u-ai: kendi anahtarda aylık harcama tavanı. Maliyet sağlayıcının saydığı
 * birimler ve yöneticinin girdiği milyon birim fiyatıyla tahmin edilir;
 * tavan dolunca serbest soru ve belge okuma durur, platform kredisine
 * sessizce düşülmez. Eşikte ve tavanda yöneticilere bildirim gider.
 */
import { Alert, Box, Button, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { AI_INVALIDATE, type OwnKeyCap, type OwnKeyList } from '../../../lib/ai';
import { useAccountMutation } from '../../../lib/queries';
import { currentLocale, t } from '../../../i18n';

const usd = (n: number) => n.toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parse = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

export function OwnKeyCapForm({ provider, label, cap, price }: { provider: string; label: string; cap: OwnKeyCap | null | undefined; /** Kayıtlı modelin liste fiyatı; bilinmiyorsa yok. */ price?: { inputUsd: number; outputUsd: number } | null }) {
  const [limit, setLimit] = useState(str(cap?.monthlyCapUsd));
  const [inPrice, setInPrice] = useState(str(cap?.inputPricePerMillionUsd));
  const [outPrice, setOutPrice] = useState(str(cap?.outputPricePerMillionUsd));
  const [warn, setWarn] = useState(String(cap?.warnPercent ?? 80));
  const save = useAccountMutation(
    (a, body: { monthlyCapUsd: number | null; inputPricePerMillionUsd: number | null; outputPricePerMillionUsd: number | null; warnPercent: number }) =>
      a.put<OwnKeyList>(`/ai/own-keys/${provider}/cap`, body),
    AI_INVALIDATE,
  );

  const l = parse(limit);
  const i = parse(inPrice);
  const o = parse(outPrice);
  const w = Number(warn);
  const bad = (n: number | null) => n !== null && (!Number.isFinite(n) || n < 0);
  const limitBad = bad(l) || l === 0;
  const priceMissing = l !== null && (i === null || o === null);
  const warnBad = !Number.isInteger(w) || w < 1 || w > 99;
  const invalid = limitBad || bad(i) || bad(o) || priceMissing || warnBad;
  const id = `cap-${provider}`;

  return (
    <Box component="section" aria-labelledby={`${id}-title`} sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
      <Typography id={`${id}-title`} variant="subtitle2">
        {t('Aylık harcama tavanı')}
      </Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
        {t('Sağlayıcı faturası sürpriz olmasın: tavan dolunca bu anahtarla serbest soru ve belge okuma ay sonuna kadar durur (hazır sorular çalışır). Maliyet, sağlayıcının saydığı birimler ve aşağıdaki fiyatlarla tahmin edilir; kesin tutar sağlayıcı faturasındadır.')}
      </Typography>
      {cap?.monthlyCapUsd != null && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {t('Bu ay (')}{cap.period}): ~{usd(cap.spentUsd)} $ / {usd(cap.monthlyCapUsd)} $ {cap.percent !== null ? `(%${cap.percent})` : ''}
          </Typography>
          <LinearProgress
            variant="determinate"
            value={Math.min(100, cap.percent ?? 0)}
            color={cap.reached ? 'error' : (cap.percent ?? 0) >= cap.warnPercent ? 'warning' : 'primary'}
            aria-label={t('{saglayici} aylık harcama', { saglayici: label })}
            sx={{ mt: 0.5 }}
          />
          {cap.reached && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {t('Tavan doldu. Yükseltirseniz istekler hemen yeniden açılır.')}
            </Alert>
          )}
        </Box>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
        <TextField
          size="small"
          label={t('Aylık tavan ($)')}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          inputProps={{ inputMode: 'decimal' }}
          error={limitBad}
          helperText={limitBad ? t('Sıfırdan büyük bir tutar girin.') : t('Boş: tavan yok')}
        />
        <TextField
          size="small"
          label={t('Girdi fiyatı ($ / 1M birim)')}
          value={inPrice}
          onChange={(e) => setInPrice(e.target.value)}
          inputProps={{ inputMode: 'decimal' }}
          error={bad(i) || (priceMissing && i === null)}
        />
        <TextField
          size="small"
          label={t('Çıktı fiyatı ($ / 1M birim)')}
          value={outPrice}
          onChange={(e) => setOutPrice(e.target.value)}
          inputProps={{ inputMode: 'decimal' }}
          error={bad(o) || (priceMissing && o === null)}
        />
        <TextField
          size="small"
          label={t('Uyarı (%)')}
          value={warn}
          onChange={(e) => setWarn(e.target.value)}
          inputProps={{ inputMode: 'numeric' }}
          error={warnBad}
          sx={{ maxWidth: { sm: 110 } }}
        />
      </Stack>
      {priceMissing && (
        <Typography variant="caption" color="error" component="p">
          {t('Tavan için girdi ve çıktı fiyatını girin (sağlayıcının fiyat sayfasında yazar).')}
        </Typography>
      )}
      {price && (i !== price.inputUsd || o !== price.outputUsd) && (
        <Button size="small" sx={{ mt: 1, mr: 1, minHeight: 44 }} onClick={() => { setInPrice(String(price.inputUsd)); setOutPrice(String(price.outputUsd)); }}>
          {t('Modelin liste fiyatını doldur')}
        </Button>
      )}
      {!priceMissing && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {t('Bu fiyatlar kayıtlı model içindir. Sohbette ya da görevde kullanılan öteki modeller kendi liste fiyatıyla sayılır.')}
        </Typography>
      )}
      <ErrorAlert error={save.error} />
      <Button
        size="small"
        variant="outlined"
        sx={{ mt: 1 }}
        disabled={invalid || save.isPending}
        onClick={() => save.mutate({ monthlyCapUsd: l, inputPricePerMillionUsd: i, outputPricePerMillionUsd: o, warnPercent: w })}
      >
        {save.isPending ? t('Kaydediliyor…') : t('Tavanı kaydet')}
      </Button>
    </Box>
  );
}
