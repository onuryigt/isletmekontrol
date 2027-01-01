/**
 * "Personel maliyeti neden değişti?": son iki tam hafta ya da ayın farkı;
 * çalışma süresi, saat ücreti, yeni başlayan ve çalışmayan kişiler
 * (docs/sozlesme/personel-maliyeti-neden-degisti.md).
 */
import { Box, Stack, Typography } from '@mui/material';

import type { LaborEffectKey, LaborWhy } from '../../api/types';
import { WhyDialog, WhyReason, WhyReasons, WhyRow, WhySection } from '../../components/WhyDialog';
import { t as translate, tx, signMark } from '../../i18n';
import { fmtDuration, fmtMoney, fmtNumber } from '../../lib/format';
import { signedMoney, whyRange, whyTone } from '../../lib/why';
import { fmtRatio } from './DailyOverview';
import { hourlyCost } from './laborInsights';

const EFFECT: Record<LaborEffectKey, string> = {
  hours: tx('Çalışma süresi'),
  rate: tx('Saat ücreti'),
  started: tx('Bu dönemde çalışmaya başlayanlar'),
  absent: tx('Bu dönemde hiç çalışmayanlar'),
  rateGap: tx('Ücreti girilmemiş günler'),
  hidden: tx('Ücretini göremediğiniz kişiler'),
};

const points = (n: number) => translate('{n} puan', { n: `${n > 0 ? signMark('+') : ''}${fmtNumber(Math.round(n * 10) / 10, 1)}` });

type Person = LaborWhy['people']['items'][number];

function personNote(p: Person): string {
  if (p.cause === 'started') return translate('Önceki dönemde çalışmamıştı; bu dönem {sure}', { sure: fmtDuration(p.after.minutes) });
  if (p.cause === 'absent') return translate('Önceki dönemde {sure} çalışmıştı; bu dönem hiç', { sure: fmtDuration(p.before.minutes) });
  if (p.cause === 'rateGap') return translate('Dönemlerden birinde ücreti girilmemiş');
  const parts = [translate('{eski} idi, {yeni} oldu', { eski: fmtDuration(p.before.minutes), yeni: fmtDuration(p.after.minutes) })];
  if (p.rate) parts.push(translate('saat ücreti {eski} idi, {yeni} oldu', { eski: fmtMoney(p.hourly?.before ?? hourlyCost(p.before) ?? 0), yeni: fmtMoney(p.hourly?.after ?? hourlyCost(p.after) ?? 0) }));
  if (p.gap) parts.push(translate('Bazı günlerde ücreti girilmemiş'));
  return parts.join(' · ');
}

export function LaborWhyDialog({ why, missing, personLink, onClose }: { why: LaborWhy; /** Ücreti girilmemiş kişi sayısı. */ missing: number; personLink?: (id: string) => string; onClose(): void }) {
  const { before, after, diff, ratio } = why;
  // Maliyet artışı işletmenin aleyhinedir: artı kırmızı yazılır.
  const row = (n: number) => ({ value: signedMoney(n), tone: whyTone(-n) });
  return (
    <WhyDialog title={translate('Personel maliyeti neden değişti?')} error={null} retry={() => undefined} onClose={onClose}>
      <Stack spacing={2.5} sx={{ pt: 1 }}>
        <Box>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{translate('{donem}, {onceki} ile kıyaslandı', { donem: whyRange(after), onceki: whyRange(before) })}</Typography>
          <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', color: whyTone(-diff) }}>
            {diff === 0 ? translate('Personel maliyeti aynı') : translate(diff < 0 ? tx('{tutar} az') : tx('{tutar} fazla'), { tutar: fmtMoney(Math.abs(diff)) })}
          </Typography>
          <Typography color="text.secondary">{translate('Personel maliyeti {eski} idi, {yeni} oldu.', { eski: fmtMoney(before.cost), yeni: fmtMoney(after.cost) })}</Typography>
        </Box>
        {why.effects.length > 0 && (
          <WhySection label={translate('Fark nereden geldi')}>
            {why.effects.map((e) => <WhyRow key={e.key} label={translate(EFFECT[e.key] ?? e.key)} note={e.people ? translate('{n} kişi', { n: e.people }) : undefined} {...row(e.effect)} />)}
            <WhyRow strong label={translate('Toplam fark')} value={signedMoney(diff)} />
          </WhySection>
        )}
        {ratio && (
          <WhySection title={translate('Ciroya oranı')}>
            <Typography color="text.secondary">{translate('{eski} idi, {yeni} oldu', { eski: fmtRatio(ratio.before), yeni: fmtRatio(ratio.after) })}</Typography>
            <WhyRow label={translate('Personel maliyeti değiştiği için')} value={points(ratio.costOnly - ratio.before)} tone={whyTone(ratio.before - ratio.costOnly)} />
            <WhyRow label={translate('Ciro değiştiği için')} note={translate('{eski} idi, {yeni} oldu', { eski: fmtMoney(before.net ?? 0), yeni: fmtMoney(after.net ?? 0) })} value={points(ratio.after - ratio.costOnly)} tone={whyTone(ratio.costOnly - ratio.after)} />
          </WhySection>
        )}
        {missing > 0 && (
          <WhySection title={translate('Bunları da dikkate alın')}>
            <WhyReasons items={[<WhyReason key="ucret" text={translate('{n} kişinin ücreti girilmemiş; çalıştığı saatler maliyete katılmadı.', { n: missing })} />]} none="" />
          </WhySection>
        )}
        {why.people.items.length > 0 && (
          <WhySection title={translate('En çok değişen kişiler')}>
            {why.people.items.map((p) => <WhyRow key={p.membershipId} label={p.personName} to={personLink?.(p.membershipId)} note={personNote(p)} {...row(p.diff)} />)}
            {why.people.rest.count > 0 && <WhyRow label={translate('Diğer {n} kişi', { n: why.people.rest.count })} {...row(why.people.rest.diff)} />}
          </WhySection>
        )}
      </Stack>
    </WhyDialog>
  );
}
