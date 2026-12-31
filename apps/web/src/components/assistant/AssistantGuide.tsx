import { Box, Link, Typography } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { currentLanguage } from '../../i18n';
import { fold } from '../../lib/fold';
import { tourForPath, tourIsHere, toursFor } from '../../lib/guides';
import { moduleOn } from '../../lib/modules';
import { can } from '../../lib/permissions';
import { helpTopic } from './helpTopic';

// Yalnız kontrol adımlarını öner. Bir kaydı görmeden neden veya sonuç bildirme.
const checks: Record<string, string> = {
  'pos-kurulum-ve-test': 'Önce şubeyi kontrol edin. Menü ve fiyatlar adımında Menü asistanı’nı açın.',
  'pos-mutfak-istasyonlari': 'Önce ürünün yönlendirmesine, sonra kategorisine bakın. Diğer şubelerin hedeflerini de kontrol edin.',
  'g-yazdirma-kuyrugu': 'Yazıcıyı seçip fişin son durumuna bakın. Tekrar göndermeden önce çıktıyı kontrol edin.',
  'stok-satis-dusumu': 'Şubeyi ve tarihi kontrol edin. Fişin durumuna ve reçetesiz satılan ürünlere bakın.',
  'stok-receteler': 'Menü ürünü veya yarı mamul sekmesini seçin. Reçetesiz ürünleri Durum alanından süzebilirsiniz.',
  'stok-sayim': 'Depoyu ve günü kontrol edin. Açık bir sayım varsa önce o kartı inceleyin.',
};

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
    title: menu ? 'Menü ve fiyatlar' : tour.title,
    hint: key === 'here' ? tour.summary : checks[key],
    // Açık ekranda adresi yenilemeyiz. Şube ve seçili adım olduğu gibi kalır.
    to: here ? null : menu ? tour.path + '?adim=menu' : tour.path,
  };
}

export function AssistantGuide({ text, access }: { text: string; access: MyAccess | undefined }) {
  const { pathname, search } = useLocation();
  const guide = assistantGuide(text, access, pathname + search);
  if (!guide) return null;
  return (
    <Box component="aside" aria-label="Ekran ipucu" sx={{ mb: 1, maxHeight: '20vh', overflowY: 'auto' }}>
      <Typography variant="body2">
        {guide.to ? (
          <Link component={RouterLink} to={guide.to} target="_blank" rel="noopener noreferrer">
            {guide.title} (yeni sekmede aç)
          </Link>
        ) : <strong>{guide.title}</strong>}
        {' · '}{guide.hint}
      </Typography>
    </Box>
  );
}
