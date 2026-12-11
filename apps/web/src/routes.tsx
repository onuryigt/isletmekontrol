import { Alert, Box, Button } from '@mui/material';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { errorText, Loading } from './components/common';
import { homePath, isManager } from './lib/permissions';
import { useAccess, useSession } from './lib/session';
import { AcceptInvitePage } from './pages/auth/AcceptInvitePage';
import { AccountPickerPage } from './pages/auth/AccountPickerPage';
import { LoginPage } from './pages/auth/LoginPage';
import { SignupPage } from './pages/auth/SignupPage';
import { BranchesPage } from './pages/panel/BranchesPage';
import { BusinessesPage } from './pages/panel/BusinessesPage';
import { OverviewPage } from './pages/panel/OverviewPage';
import { PanelLayout } from './pages/panel/PanelLayout';
import { PeoplePage } from './pages/panel/PeoplePage';
import { RolesPage } from './pages/panel/RolesPage';
import { StaffHome } from './pages/staff/StaffHome';

function RequireAuth({ children }: { children: ReactNode }) {
  const { token, loading } = useSession();
  const location = useLocation();
  if (!token) return <Navigate to="/giris" replace state={{ from: location.pathname }} />;
  if (loading) return <Loading />;
  return <>{children}</>;
}

/** Hesap seçilmiş ve o hesaptaki yetki yüklenmiş olmalı. */
function RequireAccount({ children, manager }: { children: ReactNode; manager?: boolean }) {
  const { accountId, selectAccount } = useSession();
  const access = useAccess();
  if (!accountId) return <Navigate to="/hesaplar" replace />;
  if (access.isPending) return <Loading />;
  if (access.isError) {
    return (
      <Box sx={{ p: 3, maxWidth: 480, mx: 'auto' }}>
        <Alert severity="error" sx={{ mb: 2 }}>
          {errorText(access.error)}
        </Alert>
        <Button variant="contained" onClick={() => selectAccount(null)}>
          Başka hesap seç
        </Button>
      </Box>
    );
  }
  if (manager && !isManager(access.data)) return <Navigate to="/m" replace />;
  return <>{children}</>;
}

function Home() {
  const { accountId } = useSession();
  const access = useAccess();
  if (!accountId) return <Navigate to="/hesaplar" replace />;
  if (access.isPending) return <Loading />;
  if (access.isError) return <Navigate to="/hesaplar" replace />;
  return <Navigate to={homePath(access.data)} replace />;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { token } = useSession();
  if (token) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/giris" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/kayit" element={<GuestOnly><SignupPage /></GuestOnly>} />
      <Route path="/davet" element={<AcceptInvitePage />} />
      <Route path="/hesaplar" element={<RequireAuth><AccountPickerPage /></RequireAuth>} />
      <Route
        path="/panel"
        element={
          <RequireAuth>
            <RequireAccount manager>
              <PanelLayout />
            </RequireAccount>
          </RequireAuth>
        }
      >
        <Route index element={<OverviewPage />} />
        <Route path="isletmeler" element={<BusinessesPage />} />
        <Route path="subeler" element={<BranchesPage />} />
        <Route path="kisiler" element={<PeoplePage />} />
        <Route path="roller" element={<RolesPage />} />
      </Route>
      <Route
        path="/m"
        element={
          <RequireAuth>
            <RequireAccount>
              <StaffHome />
            </RequireAccount>
          </RequireAuth>
        }
      />
      <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
