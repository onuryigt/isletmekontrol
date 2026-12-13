/** Personel ekranında Hesabım (54. aşama): panelin hesap sayfasıyla aynı içerik. */
import GradingIcon from '@mui/icons-material/GradingOutlined';
import { Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { AccountContent } from '../panel/account/AccountPage';
import { StaffShell } from './StaffShell';

export function MyAccountPage() {
  return (
    <StaffShell title="Hesabım">
      <AccountContent header={false} />
      <Button component={RouterLink} to="/m/karnem" startIcon={<GradingIcon />} sx={{ mt: 2 }}>
        Karnem (İK puanım)
      </Button>
    </StaffShell>
  );
}
