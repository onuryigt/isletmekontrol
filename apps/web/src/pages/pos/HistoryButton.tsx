import HistoryIcon from '@mui/icons-material/History';
import { Button } from '@mui/material';

import { useDs } from '../../design/ds';
import { usePosShell } from './PosShell';
import { useLanguage } from './terminalLanguage';

/** Son satışlarda aranan yoksa önceki adisyonlara tek dokunuşla geçer. */
export function HistoryButton({ onLeave }: { onLeave(): void }) {
  const shell = usePosShell();
  const { t } = useLanguage();
  const ds = useDs();
  if (!shell?.onHistorySearch) return null;
  return (
    <Button variant="outlined" color="inherit" startIcon={<HistoryIcon />} onClick={() => { onLeave(); shell.onHistorySearch?.(); }} sx={{ minHeight: 48, mx: 1.5, mb: 1.5, flexShrink: 0, borderColor: ds.line2 }}>
      {t('Geçmişte ara', 'Search history')}
    </Button>
  );
}
