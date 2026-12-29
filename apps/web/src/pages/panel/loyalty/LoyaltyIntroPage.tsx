/** Sadakat modülü kapalı hesaba tanıtım: üç kurgu, müşterinin telefonunda görünen kart örneğiyle. Yalnız gösterir. */
import { Box, Button, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';

import { Loading, PageHeader } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { loyaltyCardInk, POS_LOYALTY_COLORS } from '../../../design/tokens';
import { t, tx } from '../../../i18n';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import { LOYALTY_PATHS } from '../../../lib/loyalty';
import { moduleOn, MODULES_PATH } from '../../../lib/modules';
import { useAccess } from '../../../lib/session';
import { Frame } from './AppPreview';

const KINDS = [
  { key: 'STAMP', label: tx('Damga'), title: tx('Her alışverişte bir damga'), text: tx('Kahve gibi sık alınan ürünler için uygundur. Kaç damgada ödül verileceğini siz seçersiniz.') },
  { key: 'POINTS', label: tx('Para puan|sadakat'), title: tx('Harcadıkça puan birikir'), text: tx('Harcamanın belirlediğiniz yüzdesi puan olarak birikir; müşteri sonraki alışverişinde kullanır.') },
  { key: 'DISCOUNT', label: tx('Yüzde indirim'), title: tx('Üyeye her alışverişte indirim'), text: tx('Biriktirme yoktur. Üye kartını gösterir, belirlediğiniz indirim hemen uygulanır.') },
] as const;
type Kind = (typeof KINDS)[number]['key'];

const STEPS = [
  tx('Müşteri karekodu okutur ya da siz telefonunu yazarsınız; uygulama indirmesi gerekmez.'),
  tx('Kasada kartını gösterir; kazanım ve ödül adisyona işlenir.'),
  tx('Kimin geldiğini, neyin kazanılıp kullanıldığını raporda görürsünüz.'),
];
const EARNED = 6;
const TARGET = 10;

function SampleCard({ kind, business }: { kind: Kind; business: string }) {
  const color = POS_LOYALTY_COLORS.Kahve; // i18n-ignore tema kimliği
  const cell = { display: 'grid', placeItems: 'center', aspectRatio: '1', border: '1px solid', borderRadius: '50%' } as const;
  return (
    <Frame note={t('Örnek kart; adı, rengi ve sayıları kurulumda siz belirlersiniz.')}>
      <Box sx={{ p: 1.5 }}>
        <Stack spacing={1.5} sx={{ p: 2, minHeight: 190, borderRadius: 3, bgcolor: color, color: loyaltyCardInk(color) }}>
          <Typography fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{business}</Typography>
          {kind === 'STAMP' && (
            <>
              <Box aria-hidden sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 1 }}>
                {Array.from({ length: TARGET }, (_, i) => <Box key={i} sx={cell}>{i < EARNED ? '☕' : ''}</Box>)}
              </Box>
              <Typography variant="body2">{t('{var} / {hedef} damga', { var: EARNED, hedef: TARGET })}</Typography>
            </>
          )}
          {kind === 'POINTS' && (
            <>
              <Typography variant="h4" component="p">{t('{n} puan|kart', { n: fmtNumber(120) })}</Typography>
              <Typography variant="body2">{t('100 TL alışverişte {puan} puan', { puan: fmtMoney(500) })}</Typography>
            </>
          )}
          {kind === 'DISCOUNT' && (
            <>
              <Typography variant="h4" component="p">{t('%{n} indirim|kart', { n: 10 })}</Typography>
              <Typography variant="body2">{t('100 TL alışverişte {indirim} indirim', { indirim: fmtMoney(1000) })}</Typography>
            </>
          )}
        </Stack>
      </Box>
    </Frame>
  );
}

export function LoyaltyIntroPage() {
  const { data: access } = useAccess();
  const [kind, setKind] = useState<Kind>('STAMP');
  if (!access) return <Loading />;
  if (moduleOn(access, 'LOYALTY')) return <Navigate to={LOYALTY_PATHS.program} replace />;
  const shown = KINDS.find((k) => k.key === kind)!;
  return (
    <Stack spacing={2}>
      <PageHeader title={t('Sadakat programı')} subtitle={t('Müşterinizin geri gelmesi için üç yol. Birini seçin, kartın telefonda nasıl göründüğüne bakın.')} />
      <SectionCard>
        <Tabs value={kind} onChange={(_, v: Kind) => setKind(v)} variant="scrollable" aria-label={t('Sadakat türü')}>
          {KINDS.map((k) => <Tab key={k.key} value={k.key} label={t(k.label)} sx={{ minHeight: 48 }} />)}
        </Tabs>
        <Box sx={{ mt: 3, display: 'grid', gap: 4, alignItems: 'center', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) 320px' } }}>
          <Stack spacing={2}>
            <Typography variant="h6" component="h2">{t(shown.title)}</Typography>
            <Typography>{t(shown.text)}</Typography>
            <Box component="ol" aria-label={t('Nasıl çalışır?')} sx={{ m: 0, pl: 2.5, '& li': { mb: 1 } }}>
              {STEPS.map((s) => <Typography component="li" key={s}>{t(s)}</Typography>)}
            </Box>
            <Box>
              <Button component={Link} to={`${MODULES_PATH}?modul=LOYALTY`} variant="contained" sx={{ minHeight: 44 }}>{t('Sadakat modülünü incele')}</Button>
            </Box>
          </Stack>
          <SampleCard kind={kind} business={access.account.name} />
        </Box>
      </SectionCard>
    </Stack>
  );
}
