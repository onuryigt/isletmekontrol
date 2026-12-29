/**
 * Müşteri cari kartının sadakat sekmesi (55. aşama): karta bağlı üyeler,
 * bakiyeleri ve son hareketleri. Üye, sadakat ekranından cari karta bağlanır.
 */
import { Box, Button, Card, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { balanceLabel, LOYALTY_PATHS, pointsLabel, TX_KIND_LABEL, usePartyLoyalty } from '../../../lib/loyalty';
import { NUM } from '../finance/ledgerCommon';
import { t as translate } from '../../../i18n';

export function PartyLoyaltyTab({ partyId }: { partyId: string }) {
  const q = usePartyLoyalty(partyId);
  const d = q.data;
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorAlert error={q.error} />;
  if (!d) return null;
  const type = d.program.type;
  const currency = d.currency;
  return (
    <Stack spacing={2}>
      {d.members.length === 0 ? (
        <EmptyState
          title={translate('Bu karta bağlı sadakat üyesi yok')}
          text={translate('Sadakat üyesinin ayrıntısında Düzenle\'den müşteri cari kartını seçerek bağlayabilirsiniz.')}
          action={
            <Button variant="outlined" component={RouterLink} to={LOYALTY_PATHS.members}>
              {translate('Sadakat üyelerine git')}
            </Button>
          }
        />
      ) : (
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Bağlı sadakat üyeleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Üye')}</TableCell>
                <TableCell align="right">{translate('Bakiye')}</TableCell>
                <TableCell align="right">{translate('Ziyaret')}</TableCell>
                <TableCell>{translate('Son ziyaret')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {d.members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    {m.name}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {m.code}
                      {m.phone ? ` · ${m.phone}` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={NUM}>
                    {balanceLabel(type, m.balance, currency)}
                  </TableCell>
                  <TableCell align="right" sx={NUM}>
                    {m.visitCount}
                  </TableCell>
                  <TableCell>{m.lastVisitAt ? fmtDate(m.lastVisitAt.slice(0, 10)) : '–'}</TableCell>
                  <TableCell align="right">
                    <Button size="small" component={RouterLink} to={`${LOYALTY_PATHS.members}?uye=${m.id}`}>
                      {translate('Aç')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {d.transactions.length > 0 && (
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {translate('Son hareketler')}
          </Typography>
          <TableContainer component={Card}>
            <Table size="small" aria-label={translate('Sadakat hareketleri')}>
              <TableBody>
                {d.transactions.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(t.createdAt)}</TableCell>
                    <TableCell>{t.memberName}</TableCell>
                    <TableCell>
                      {translate(TX_KIND_LABEL[t.kind])}
                      {t.reversed && (
                        <Box component="span" sx={{ ml: 1 }}>
                          <StatusBadge status="info" label={translate('Geri alındı')} />
                        </Box>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {pointsLabel(type, t.points, currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Stack>
  );
}
