/**
 * Ağ adresleri ve kapılar (yardım sayfası): işletmenin internet ya da güvenlik
 * duvarı sorumlusuna verilecek liste. Ana kasa kapıları `apps/windows-branch/Hub.cs`
 * ile aynı tutulur (test denetler). Bildirim adresleri Google ve Apple'ın kendi
 * ağ belgelerinden alınmıştır.
 */
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { Alert, Box, Button, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { SectionCard } from '../../../components/ui';
import { t, tx } from '../../../i18n';

interface NetRow {
  address: string;
  port: string;
  why: string;
}

/** Dışarıya (internete) açılacak adresler. */
export const NET_ROWS: NetRow[] = [
  { address: 'roofpos.com', port: 'TCP 443', why: tx('Giriş ve tanıtım sayfası') },
  { address: '*.roofpos.com', port: 'TCP 443', why: tx('Satış ekranı, yönetim paneli, QR menü ve mutfak ekranı') },
  { address: 'fcm.googleapis.com, mtalk.google.com', port: 'TCP 443, 5228-5230', why: tx('Android telefon ve Chrome bildirimleri') },
  { address: '*.push.apple.com (17.0.0.0/8)', port: 'TCP 443, 5223', why: tx('iPhone, iPad ve Mac bildirimleri') },
  { address: '*.notify.windows.com', port: 'TCP 443', why: tx('Windows ve Edge bildirimleri') },
  { address: '*.push.services.mozilla.com', port: 'TCP 443', why: tx('Firefox bildirimleri') },
];

/** Yalnız şubenin kendi ağında, cihazlar arasında. */
export const LAN_ROWS: NetRow[] = [
  { address: tx('Kasadan ağ yazıcısına'), port: 'TCP 9100', why: tx('Fiş ve mutfak yazdırma. Yazıcı kartında başka kapı yazıyorsa o kapı.') },
  { address: tx('Kasalardan ana kasaya'), port: 'TCP 47820', why: tx('İnternet kesilince kasaların birlikte çalışması') },
  { address: tx('Kasalardan ana kasaya'), port: 'UDP 47821', why: tx('Ana kasanın ağda kendiliğinden bulunması') },
];

const notes = () => [
  t('Şubeye dışarıdan bağlantı açmayın: kapı yönlendirme gerekmez, bağlantıyı her zaman şubedeki cihaz başlatır.'),
  t('Roof POS adreslerine IP ile değil alan adıyla izin verin; IP adresleri haber verilmeden değişebilir.'),
  t('Ağdan bağlanan ödeme cihazının adresi ve kapısı cihazın kendi ekranında ya da kurulum belgesinde yazar.'),
];

/** E-posta ya da mesajla gönderilecek düz metin. */
export function networkText(): string {
  const line = (r: NetRow) => `- ${t(r.address)} | ${r.port} | ${t(r.why)}`;
  return [t('İnternete açılacak adresler'), ...NET_ROWS.map(line), '', t('Şube içindeki kapılar'), ...LAN_ROWS.map(line), '', ...notes()].join('\n');
}

/** Telefonda üçüncü sütun yerine açıklama adresin altına iner. */
const WIDE = { display: { xs: 'none', sm: 'table-cell' } } as const;

function Rows({ label, first, rows }: { label: string; first: string; rows: NetRow[] }) {
  return (
    <Box sx={{ mt: 2 }}>
      <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', mb: 0.5 }}>
        {label}
      </Typography>
      <TableContainer>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>{first}</TableCell>
              <TableCell>{t('Kapı (port)')}</TableCell>
              <TableCell sx={WIDE}>{t('Ne için')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.address}${r.port}`}>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>
                  {t(r.address)}
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ display: { sm: 'none' } }}>
                    {t(r.why)}
                  </Typography>
                </TableCell>
                <TableCell dir="ltr" sx={{ textAlign: 'start' }}>{r.port}</TableCell>
                <TableCell sx={WIDE}>{t(r.why)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

export function NetworkAddresses() {
  const [params] = useSearchParams();
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const focus = params.get('bolum') === 'ag';
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView?.({ block: 'start' });
  }, [focus]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(networkText());
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };
  return (
    <Box ref={ref} sx={{ mt: 3, scrollMarginTop: 80 }}>
      <SectionCard
        title={t('Ağ adresleri ve kapılar')}
        subtitle={t('İnternetinizde kısıtlama ya da güvenlik duvarı varsa bu listeyi ağ sorumlunuza verin.')}
        action={
          <Button size="small" variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => void copy()}>
            {t('Listeyi kopyala')}
          </Button>
        }
      >
        {copied && (
          <Alert severity={copied === 'ok' ? 'success' : 'error'} onClose={() => setCopied(null)}>
            {copied === 'ok' ? t('Liste kopyalandı.') : t('Kopyalanamadı. Metni tablodan seçip kopyalayın.')}
          </Alert>
        )}
        <Rows label={t('İnternete açılacak adresler')} first={t('Adres|ağ')} rows={NET_ROWS} />
        <Rows label={t('Şube içindeki kapılar')} first={t('Bağlantı')} rows={LAN_ROWS} />
        <Box component="ul" sx={{ mt: 2, mb: 0, paddingInlineStart: 2.5, color: 'text.secondary', fontSize: 14 }}>
          {notes().map((n) => (
            <li key={n}>{n}</li>
          ))}
        </Box>
      </SectionCard>
    </Box>
  );
}
