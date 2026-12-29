/**
 * Yardım sayfası (51. aşama): hızlı başlangıç bağlantıları, sık sorulanlar
 * (aramalı), turlar, yenilikler ve kısayollar. Metinler bu ürün için
 * yazıldı; yalnızca kişinin açabildiği ekranlara bağlantı verilir.
 */
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, Grid, InputAdornment, Link, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { PageHeader } from '../../../components/common';
import { modKey, openPalette } from '../../../components/shell/events';
import { SectionCard } from '../../../components/ui';
import { toursFor } from '../../../lib/guides';
import { can, canAny, isOwner, type PermissionKey } from '../../../lib/permissions';
import { supportLink } from '../../../lib/phase54';
import { useReleaseUnread } from '../../../lib/releaseNotes';
import { useAccess } from '../../../lib/session';
import { fold } from '../../../lib/shellIndex';
import { t, tx } from '../../../i18n';
import { NetworkAddresses } from './NetworkAddresses';

interface Faq {
  q: string;
  a: string;
  link?: { to: string; label: string; permission?: PermissionKey; anyOf?: PermissionKey[]; ownerOnly?: boolean };
}

/** Destek talepleri sayfası (54. aşama). */
export const SUPPORT_PATH = '/panel/destek';

export const FAQS: Faq[] = [
  {
    q: tx('Ekip arkadaşımı nasıl eklerim?'),
    a: tx('Kişiler sayfasında "Davet et" ile telefon numarası ya da e-posta girin. Kişi gelen bağlantıyla kendi telefonundan katılır; rolünü ve şubesini davette seçersiniz.'),
    link: { to: '/panel/kisiler', label: tx('Kişiler'), permission: 'MEMBER_VIEW' },
  },
  {
    q: tx('Bir yönetici neden bazı şubeleri göremiyor?'),
    a: tx('Rollerde her iznin bir kapsamı vardır: hesap, işletme, şube ya da yalnızca kendi kayıtları. Şube kapsamlı yönetici yalnız atandığı şubeleri görür; menü, kartlar ve arama buna göre süzülür.'),
    link: { to: '/panel/roller', label: tx('Roller ve izinler'), permission: 'ROLE_VIEW' },
  },
  {
    q: tx('Giriş-çıkış saati yanlış girilmiş, nasıl düzeltirim?'),
    a: tx('Giriş-çıkış sayfasında kaydı açıp saati düzeltin ve kısa bir gerekçe yazın. Eski ve yeni saat kayıt geçmişinde kalır; puantaj kendiliğinden güncellenir.'),
    link: { to: '/panel/giris-cikis', label: tx('Giriş-çıkış'), permission: 'ATTENDANCE_MANAGE' },
  },
  {
    q: tx('Genel bakıştaki "önceki döneme göre" farkı nasıl hesaplanıyor?'),
    a: tx('Seçtiğiniz dönem aynı uzunluktaki bir önceki dönemle karşılaştırılır (bu hafta için geçen hafta, bu ay için geçen ayın aynı günleri). Dönem bugünü içeriyorsa önceki dönemin son günü de aynı saate kadar sayılır, böylece yarım gün tam günle karşılaştırılmaz.'),
    link: { to: '/panel', label: tx('Genel bakış') },
  },
  {
    q: tx('Kasadan veri gelmiyor uyarısı ne demek?'),
    a: tx('Satış kaynağından beklenen sürede yeni satış gelmediğinde ya da bağlantı hata verdiğinde çıkar. Uyarı süresi Kasa bağlantı merkezinde kaynak kaynak ayarlanır; süre girilmemişse bir gün kabul edilir.'),
    link: { to: '/panel/kasa-merkezi', label: tx('Kasa bağlantı merkezi'), permission: 'POS_HUB_MANAGE' },
  },
  {
    q: tx('Listeyi Excel ya da PDF olarak nasıl alırım?'),
    a: tx('Dışa aktarma düğmesi olan listelerde Excel, CSV, PDF ve yazdır seçenekleri vardır. Liste ekranda nasıl süzüldüyse dosya da öyle çıkar. PDF için yazdırma penceresinde "PDF olarak kaydet"i seçin.'),
  },
  {
    q: tx('Bir kaydı sildim, geri alabilir miyim?'),
    a: tx('Çoğu kayıt silinmez, arşivlenir. Listenin üstündeki "Arşiv" görünümünden kaydı bulup geri alabilirsiniz. Kalıcı silme yalnızca hiç kullanılmamış kayıtlarda ve onayla yapılır.'),
  },
  {
    q: tx('Bir modülü (satış, stok, cari) nasıl açarım?'),
    a: tx('Modüller sayfasından açıp kapatabilirsiniz. Kapalı modülün ekranları menüde "Paketinizde yok" altında görünür ve verileriniz silinmez.'),
    link: { to: '/panel/ayarlar/moduller', label: tx('Modüller'), permission: 'ACCOUNT_MANAGE' },
  },
  {
    q: tx('Verilerimi nasıl dışa aktarırım ya da hesabı nasıl kapatırım?'),
    a: tx('Verilerim ve gizlilik sayfasında hesabın bütün verilerini indirebilir, hesap sahibiyseniz kapatma talebi verebilirsiniz. Kapatma bir süre geri alınabilir.'),
    link: { to: '/panel/gizlilik', label: tx('Verilerim ve gizlilik') },
  },
  {
    q: tx('Bildirimleri nasıl azaltırım?'),
    a: tx('Bildirim zilindeki ayarlar düğmesinden türlere göre uygulama içi, e-posta ve telefon bildirimlerini açıp kapatabilir, sessiz saat belirleyebilirsiniz. Hesapla ilgili zorunlu bildirimler kapatılamaz.'),
  },
];

function linkAllowed(access: Parameters<typeof can>[0], l: NonNullable<Faq['link']>) {
  if (l.ownerOnly) return isOwner(access);
  if (l.anyOf) return canAny(access, l.anyOf);
  return !l.permission || can(access, l.permission);
}

export function HelpPage() {
  const { data: access } = useAccess();
  const canSupport = can(access, 'SUPPORT_CREATE');
  const [q, setQ] = useState('');
  const unread = useReleaseUnread(true).data?.unread ?? 0;
  const tours = toursFor(access);
  const faqs = useMemo(() => {
    const term = fold(q);
    return term ? FAQS.filter((f) => fold(`${t(f.q)} ${t(f.a)}`).includes(term)) : FAQS;
  }, [q]);

  return (
    <>
      <PageHeader
        title={t('Yardım')}
        subtitle={t('Sık sorulanlar, ekran turları ve yenilikler.')}
        action={
          <Button variant="contained" startIcon={<SearchIcon />} onClick={openPalette}>
            {t('Panelde ara ({kisayol}+K)', { kisayol: modKey() })}
          </Button>
        }
      />
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Rehberler')} subtitle={t('{length} ekran turu ve kurulum adımları', { length: tours.length })}>
            <Button component={RouterLink} to="/panel/rehberler" variant="outlined" size="small">
              {t('Rehberleri aç')}
            </Button>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Yenilikler')} subtitle={unread > 0 ? t('{unread} okunmamış yenilik var', { unread }) : t('Son eklenen özellikler ve düzeltmeler')}>
            <Button component={RouterLink} to="/panel/yenilikler" variant="outlined" size="small">
              {t('Yenilikleri gör')}
            </Button>
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <SectionCard title={t('Destek')} subtitle={canSupport ? t('Sorunuzu yazın, yanıtı bildirim ve e-postayla alın.') : t('Sorunuz burada yoksa hesap sahibinize ya da yöneticinize yazın.')}>
            {canSupport ? (
              <Stack direction="row" spacing={1}>
                <Button component={RouterLink} to={supportLink('/panel/yardim')} variant="outlined" size="small">
                  {t('Destek talebi aç')}
                </Button>
                <Button component={RouterLink} to={SUPPORT_PATH} size="small">
                  {t('Taleplerim')}
                </Button>
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {t('Destek talebini hesap sahibi ya da yöneticiler açabilir.')}
              </Typography>
            )}
          </SectionCard>
        </Grid>
      </Grid>
      <SectionCard
        title={t('Sık sorulanlar')}
        action={
          <TextField
            size="small"
            placeholder={t('Sorularda ara')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            slotProps={{ htmlInput: { 'aria-label': t('Sık sorulanlarda ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          />
        }
      >
        {faqs.length === 0 ? (
          <Typography color="text.secondary">{t('Bu sözcükle eşleşen soru yok.')}{' '}{t('{kisayol}+K ile panelin tamamında arayabilirsiniz.', { kisayol: modKey() })}</Typography>
        ) : (
          <Box>
            {faqs.map((f) => (
              <Accordion key={f.q} disableGutters elevation={0} sx={{ '&:before': { display: 'none' }, borderBottom: '1px solid', borderColor: 'divider' }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <Typography sx={{ fontWeight: 500 }}>{t(f.q)}</Typography>
                </AccordionSummary>
                <AccordionDetails>
                  <Typography variant="body2" color="text.secondary">
                    {t(f.a)}
                  </Typography>
                  {f.link && linkAllowed(access, f.link) && (
                    <Stack direction="row" sx={{ mt: 1 }}>
                      <Link component={RouterLink} to={f.link.to}>
                        {t('{sayfa} sayfasına git', { sayfa: t(f.link.label) })}
                      </Link>
                    </Stack>
                  )}
                </AccordionDetails>
              </Accordion>
            ))}
          </Box>
        )}
      </SectionCard>
      <NetworkAddresses />
    </>
  );
}
