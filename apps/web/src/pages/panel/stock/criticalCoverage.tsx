/**
 * Kritik seviye ne kadar girilmiş. Boş kritik listesi "stoklar yeterli" demek
 * değildir: seviyesi olmayan ürünün azaldığı bilinemez.
 * docs/sozlesme/rapor-fiyat-kritik.md, 3. bölüm; sayılar yoksa sunucu eskidir.
 */
import { Box, Button, Link, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState } from '../../../components/common';
import { t } from '../../../i18n';
import { type LevelCoverage, STOCK_PATHS } from '../../../lib/stock';

export type CoverageState = 'unknown' | 'empty' | 'none' | 'partial' | 'full';

export function coverageState(c: LevelCoverage): CoverageState {
  if (c.levelProductCount === undefined) return 'unknown';
  if (c.levelProductCount === 0) return 'empty';
  if (!c.levelTrackedCount) return 'none';
  return c.levelMissingCount ? 'partial' : 'full';
}

/** Kritik sayısının yanında: kaç ürünün seviyesi eksik. Eksik yoksa boş. */
export const missingNote = (c: LevelCoverage) => (c.levelMissingCount ? t('{n} üründe kritik seviye eksik', { n: c.levelMissingCount }) : undefined);

/** Kritik liste boşken ne yazılacağı; eski sunucuda ya da süzgeç hiç ürün bırakmadıysa null. */
export function emptyCriticalText(c: LevelCoverage, filtered = false): { title: string; text: string; link: boolean } | null {
  const state = coverageState(c);
  if (state === 'unknown' || (state === 'empty' && filtered)) return null;
  if (state === 'empty') return { title: t('Henüz stokta izlenen ürün yok'), text: t('Önce ürün kartlarını ekleyin.'), link: true };
  if (state === 'none') return { title: t('Kritik seviye girilmemiş'), text: t('Azalan ürünü görmek için ürün kartında ya da şubeye özel olarak kritik seviye girin.'), link: true };
  if (state === 'partial')
    return { title: t('Seviyesi girilen ürünler yeterli'), text: t('{n} üründe kritik seviye en az bir şubede eksik; o ürünler azalsa da burada görünmez.', { n: c.levelMissingCount ?? 0 }), link: true };
  return { title: t('Hepsi yeterli'), text: t('Bütün ürünler kritik seviyenin üstünde.'), link: false };
}

export function EmptyCritical({ coverage, filtered, fallback }: { coverage: LevelCoverage; filtered: boolean; fallback: { title: string; text: string } }) {
  const e = emptyCriticalText(coverage, filtered);
  return (
    <EmptyState
      title={e?.title ?? fallback.title}
      text={e?.text ?? fallback.text}
      action={
        e?.link && (
          <Button component={RouterLink} to={STOCK_PATHS.products} variant="outlined">
            {t('Ürün kartlarına git')}
          </Button>
        )
      }
    />
  );
}

/** Kart içinde kısa biçim (stok genel bakış). */
export function EmptyCriticalInline({ coverage }: { coverage: LevelCoverage }) {
  const e = emptyCriticalText(coverage);
  if (!e) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t('Kritik seviyenin altında ürün yok. Kritik seviye ürün kartında tanımlanır.')}
      </Typography>
    );
  }
  return (
    <Box>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {e.title}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {e.text}{' '}
        {e.link && (
          <Link component={RouterLink} to={STOCK_PATHS.products}>
            {t('Ürün kartlarına git')}
          </Link>
        )}
      </Typography>
    </Box>
  );
}
