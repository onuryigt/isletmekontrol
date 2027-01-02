import { Box, Link, Typography } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { currentLanguage, t } from '../../i18n';
import { fold } from '../../lib/fold';
import { tourForPath, tourIsHere, toursFor } from '../../lib/guides';
import { moduleOn } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { anchor, TITLE, type TourDef } from '../../lib/tours/types';
import { helpTopic } from './helpTopic';

// İpucunda ekranın kendi rehberindeki kontrol adımını kullan.
// Sıra değişirse farklı bir adım (ör. kaydetme) seçilmesin.
function hintFor(tour: TourDef, key: string) {
  const step = (name: string) => tour.steps.find(s => s.target === anchor(name));
  switch (key) {
    case 'pos-kurulum-ve-test':
      return [t('Şubeyi seçin'), t('Menü ve fiyatlar'), t('Menü asistanı')].join(' → ');
    case 'pos-mutfak-istasyonlari':
      return tour.steps.find(s => s.target === TITLE)?.text;
    case 'g-yazdirma-kuyrugu':
      return step('g-yazdirma-kuyrugu-isler')?.text;
    case 'stok-satis-dusumu':
      return [step('stok-dusum-durumlar')?.text, step('stok-dusum-recetesiz')?.text].filter(Boolean).join(' · ');
    case 'stok-receteler':
      return step('stok-recete-durum')?.text;
    case 'stok-sayim':
      return step('stok-sayim-durum')?.text;
    default:
      return tour.summary;
  }
}

export function assistantGuide(text: string, access: MyAccess | undefined, location: string) {
  if (!access || !can(access, 'AI_USE') || !moduleOn(access, 'AI') || currentLanguage() !== 'tr') return null;
  const key = helpTopic(fold(text));
  if (!key) return null;
  const tour = key === 'here' ? tourForPath(access, location) : toursFor(access).find(t => t.key === key);
  if (!tour || tour.journey || !tour.path.startsWith('/panel/')) return null;
  if (tour.path.startsWith('/panel/stok/') && !moduleOn(access, 'STOCK')) return null;
  if (tour.path.startsWith('/panel/satis-ekrani/') && !moduleOn(access, 'POS')) return null;

  const here = tourIsHere(tour, location);
  const menu = key === 'pos-kurulum-ve-test';
  return {
    title: menu ? t('Menü ve fiyatlar') : tour.title,
    hint: hintFor(tour, key) || tour.summary,
    // Açık ekranda adresi yenilemeyiz. Şube ve seçili adım olduğu gibi kalır.
    to: here ? null : menu ? tour.path + '?adim=menu' : tour.path,
  };
}

export function AssistantGuide({ text, access }: { text: string; access: MyAccess | undefined }) {
  const { pathname, search } = useLocation();
  const guide = assistantGuide(text, access, pathname + search);
  if (!guide) return null;
  return (
    <Box component="aside" aria-label={t('Bu sayfada yardım')} sx={{ mb: 1, maxHeight: '20vh', overflowY: 'auto' }}>
      <Typography variant="body2">
        {guide.to ? (
          <Link component={RouterLink} to={guide.to} target="_blank" rel="noopener noreferrer">
            {guide.title} ({t('Yeni sekmede aç')})
          </Link>
        ) : <strong>{guide.title}</strong>}
        {' · '}{guide.hint}
      </Typography>
    </Box>
  );
}
