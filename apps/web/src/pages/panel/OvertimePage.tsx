import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import { Box, Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

import { PageHeader } from '../../components/common';
import { OvertimePanel } from './OvertimePanel';
import { t } from '../../i18n';

/** Fazla mesai kayıtları: bildirimler, kararlar ve kişi toplamları. */
export function OvertimePage() {
  return (
    <Box>
      <PageHeader
        title={t('Fazla mesai')}
        subtitle={t('Geç çıkıştan doğan ve sonradan bildirilen fazla mesailer. Onaylanan süre puantaja ayrı sütunda yansır.')}
        action={
          <Button component={RouterLink} to="/panel/mesai-kurallari" startIcon={<SettingsIcon />}>
            {t('Mola ve mesai kuralları')}
          </Button>
        }
      />
      <OvertimePanel />
    </Box>
  );
}
