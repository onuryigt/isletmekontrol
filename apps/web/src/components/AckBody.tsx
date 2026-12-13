import { Box, Typography } from '@mui/material';

import { parseBody } from '../lib/ackDocuments';

/**
 * Belge metni. Metin yalnızca düz yazı olarak basılır (React metin düğümü);
 * içindeki HTML ya da betik çalışmaz.
 */
export function AckBody({ text, dense }: { text: string; dense?: boolean }) {
  const blocks = parseBody(text);
  return (
    <Box sx={{ fontSize: dense ? 13.5 : 15, lineHeight: 1.65, overflowWrap: 'anywhere' }}>
      {blocks.map((b, i) =>
        b.kind === 'heading' ? (
          <Typography key={i} component="h3" sx={{ fontWeight: 600, fontSize: dense ? 15 : 17, mt: i === 0 ? 0 : 2.5, mb: 1 }}>
            {b.text}
          </Typography>
        ) : b.kind === 'list' ? (
          <Box key={i} component="ul" sx={{ pl: 2.5, my: 1 }}>
            {b.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </Box>
        ) : (
          <Typography key={i} component="p" sx={{ font: 'inherit', whiteSpace: 'pre-line', my: 1 }}>
            {b.text}
          </Typography>
        ),
      )}
    </Box>
  );
}
