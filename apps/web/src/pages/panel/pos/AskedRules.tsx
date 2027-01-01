import { Box, Button, Stack, Typography } from '@mui/material';

import { SectionCard } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { t } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import type { AskedRule } from '../../../lib/posApprovals';

const wait = (s: number) => (s < 90 ? t('{n} sn', { n: fmtNumber(s) }) : t('{n} dk', { n: fmtNumber(Math.round(s / 60)) }));

/** Kasada gerçekten sorulan onayların sonucu ve hep onaylanan küçük tutarlar için eşik önerisi. */
export function AskedRules({ asked, labels, rules, busy, onThreshold }: {
  asked: AskedRule[]; labels: Record<string, string>; rules: { action: string; enabled: boolean; threshold: number }[] | null; busy: boolean; onThreshold(action: string, threshold: number): void;
}) {
  const ds = useDs();
  return (
    <SectionCard title={t('Son 30 günde sorulan onaylar')} subtitle={t('Kasanın gerçekten sorduğu onaylar ve yanıtları. Yetkisi ya da sınırı yetmediği için sorulanlar da sayılır. PIN girilmeden vazgeçilen istekler kaydedilmez, burada görünmez.')}>
      <Stack component="ul" aria-label={t('Sorulan onaylar')} spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {asked.map((a) => {
          const label = labels[a.action] ?? a.action, draft = rules?.find((r) => r.action === a.action), s = a.suggest;
          const facts = [
            a.refused || a.unanswered ? t('{n} onaylandı', { n: fmtNumber(a.approved) }) : t('hepsi onaylandı'),
            a.refused > 0 && t('{n} geri çevrildi', { n: fmtNumber(a.refused) }),
            a.unanswered > 0 && t('{n} yanıtsız kaldı', { n: fmtNumber(a.unanswered) }),
            a.medianSeconds !== null && t('yanıt çoğunlukla {sure} içinde geldi', { sure: wait(a.medianSeconds) }),
          ].filter(Boolean).join(', ');
          return (
            <Box key={a.action} component="li" aria-label={label}>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                <b>{t('{islem}: {n} kez soruldu', { islem: label, n: fmtNumber(a.count) })}</b>, {facts}.
              </Typography>
              {s && draft?.enabled && draft.threshold < s.threshold && (
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                  <Typography variant="body2" sx={{ color: ds.ink2, flex: '1 1 260px' }}>
                    {t('Eşik {esik} olsaydı {n} tanesi sorulmazdı. Bunların hepsi onaylanmıştı, toplamı {tutar}.', { esik: fmtMoney(s.threshold), n: fmtNumber(s.count), tutar: fmtMoney(s.amount) })}
                  </Typography>
                  <Button size="small" variant="outlined" disabled={busy} onClick={() => onThreshold(a.action, s.threshold)} aria-label={t('{islem}: eşiği {esik} yap', { islem: label, esik: fmtMoney(s.threshold) })}>
                    {t('Eşiği {esik} yap', { esik: fmtMoney(s.threshold) })}
                  </Button>
                </Stack>
              )}
            </Box>
          );
        })}
      </Stack>
    </SectionCard>
  );
}
