/** Üst çubuktaki konum satırı: "Personel › Kişiler › Kişi kartı". */
import { Box, Breadcrumbs, Link, Typography } from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router-dom';

import type { MyAccess } from '../../api/types';
import { crumbsFor, type ShellNavGroup } from '../../lib/shellIndex';
import { t } from '../../i18n';

export function ShellCrumbs({ groups, access }: { groups: ShellNavGroup[]; access: MyAccess | undefined }) {
  const { pathname } = useLocation();
  const crumbs = crumbsFor(pathname, groups, access);
  if (!crumbs.length) return null;
  return (
    <Box sx={{ minWidth: 0, mr: 2 }} data-testid="shell-crumbs">
      <Breadcrumbs aria-label={t('Konum')} separator="›" sx={{ fontSize: 13, '& .MuiBreadcrumbs-ol': { flexWrap: 'nowrap' }, '& .MuiBreadcrumbs-li': { minWidth: 0 } }}>
        {crumbs.map((c, i) =>
          i === crumbs.length - 1 ? (
            <Typography key={i} sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }} noWrap aria-current="page">
              {c.label}
            </Typography>
          ) : c.to ? (
            <Link key={i} component={RouterLink} to={c.to} underline="hover" color="text.secondary" sx={{ fontSize: 13 }} noWrap>
              {c.label}
            </Link>
          ) : (
            <Typography key={i} sx={{ fontSize: 13, color: 'text.secondary' }} noWrap>
              {c.label}
            </Typography>
          ),
        )}
      </Breadcrumbs>
    </Box>
  );
}
