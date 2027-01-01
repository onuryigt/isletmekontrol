/** Dış uygulama ya da site açan düğmeler: adisyon işlemlerinde ve panelde seçilen öteki ekranlarda. */
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, Button } from '@mui/material';
import { createContext, useContext } from 'react';

import { payButtonSx } from '../../lib/payButtonLook';
import { fillLink, linkAllowed, type LinkScreen, type TillLink } from '../../lib/tillLinks';
import { useLanguage } from './terminalLanguage';

/** İşletmenin bağlantı düğmeleri; kasa ekranının tamamında geçer. */
export const TillLinksContext = createContext<TillLink[] | undefined>(undefined);

export function TillLinkButtons({ links, ticket, onOpen, oneLine }: { /** Tek satırda yana kayar; kalem listesine yer bırakır. */ oneLine?: boolean; links?: TillLink[]; ticket: Parameters<typeof fillLink>[1]; onOpen?(): void }) {
  const { t } = useLanguage();
  const open = (links ?? []).filter((x) => linkAllowed(x.url));
  if (!open.length) return null;
  return (
    <Box role="group" aria-label={t('Bağlantılar', 'Links')} sx={{ display: 'flex', gap: 1, mt: 1.5, ...(oneLine ? { flex: 'none', overflowX: 'auto', '& > *': { flex: 'none' } } : { flexWrap: 'wrap' }) }}>
      {open.map((x) => (
        <Button key={x.name} component="a" variant="outlined" startIcon={<OpenInNewIcon />} href={fillLink(x.url, ticket)} {...(/^https?:/i.test(x.url) && { target: '_blank' })} rel="noopener noreferrer" onClick={onOpen} sx={payButtonSx(x)}>
          {x.name}
        </Button>
      ))}
    </Box>
  );
}

/** Bu ekrana konmuş düğmeler; yoksa hiçbir şey çizilmez. */
export function TillLinkRow({ screen, ticket }: { screen: LinkScreen; ticket: Parameters<typeof fillLink>[1] }) {
  return <TillLinkButtons links={useContext(TillLinksContext)?.filter((x) => x.screens?.includes(screen))} ticket={ticket} oneLine={screen === 'PAYMENT'} />;
}
