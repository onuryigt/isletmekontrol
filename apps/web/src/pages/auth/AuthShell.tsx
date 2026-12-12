import { Box, Paper, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { BRAND } from '../../config';

export function Logo({ size = 40 }: { size?: number }) {
  return <Box component="img" src="/icons/icon.svg" alt="" sx={{ width: size, height: size, display: 'block' }} />;
}

export function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, bgcolor: 'background.default' }}>
      <Paper variant="outlined" sx={{ width: '100%', maxWidth: wide ? 560 : 420, p: { xs: 3, sm: 4 }, borderRadius: 4 }}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 3, color: 'inherit', textDecoration: 'none', width: 'fit-content' }} component={RouterLink} to="/" aria-label={`${BRAND} ana sayfa`}>
          <Logo />
          <Typography variant="h6" component="div">
            {BRAND}
          </Typography>
        </Stack>
        <Typography variant="h5" component="h1">
          {title}
        </Typography>
        {subtitle && (
          <Typography color="text.secondary" sx={{ mt: 0.5, mb: 1 }}>
            {subtitle}
          </Typography>
        )}
        <Box sx={{ mt: 2 }}>{children}</Box>
      </Paper>
    </Box>
  );
}
