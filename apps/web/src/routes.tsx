import { Alert, Box, Button } from '@mui/material';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { errorText, Loading } from './components/common';
import { can, homePath, isManager, isOwner, PermissionKey } from './lib/permissions';
import { useAccess, useSession } from './lib/session';
import { AcceptInvitePage } from './pages/auth/AcceptInvitePage';
import { AccountPickerPage } from './pages/auth/AccountPickerPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { SignupPage } from './pages/auth/SignupPage';
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage';
import { LegalPage } from './pages/legal/LegalPage';
import { PRIVACY_NOTICE, TERMS } from './pages/legal/texts';
import { AttendancePanelPage } from './pages/panel/AttendancePanelPage';
import { BillingPage } from './pages/panel/BillingPage';
import { BranchesPage } from './pages/panel/BranchesPage';
import { BusinessesPage } from './pages/panel/BusinessesPage';
import { LeavesPanelPage } from './pages/panel/LeavesPanelPage';
import { OverviewPage } from './pages/panel/OverviewPage';
import { PanelLayout } from './pages/panel/PanelLayout';
import { PeoplePage } from './pages/panel/PeoplePage';
import { ReportsPage } from './pages/panel/ReportsPage';
import { RolesPage } from './pages/panel/RolesPage';
import { SalesPage } from './pages/panel/SalesPage';
import { LaborCostPage } from './pages/panel/LaborCostPage';
import { SalesSourcesPage } from './pages/panel/SalesSourcesPage';
import { ShiftPlanPage } from './pages/panel/ShiftPlanPage';
import { TasksPanelPage } from './pages/panel/TasksPanelPage';
import { MyDataPage, PrivacyPage } from './pages/privacy/PrivacyPage';
import { MyAttendancePage } from './pages/staff/MyAttendancePage';
import { MyLeavePage } from './pages/staff/MyLeavePage';
import { MyShiftsPage } from './pages/staff/MyShiftsPage';
import { MyTasksPage } from './pages/staff/MyTasksPage';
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

/** Personel ekranı: oturum ve seçili hesap gerekir. */
function Staff({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <RequireAccount>{children}</RequireAccount>
    </RequireAuth>
  );
}

/** Abonelik gibi yalnızca hesap sahibinin göreceği sayfalar. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!access.data || !isOwner(access.data)) return <Navigate to="/panel" replace />;
  return <>{children}</>;
}

/** Yetkisi olmayan menüde görmez; bağlantıyla gelirse panele döner. */
function RequirePermission({ permission, children }: { permission: PermissionKey; children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!can(access.data, permission)) return <Navigate to="/panel" replace />;
  return <>{children}</>;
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
      <Route path="/sifremi-unuttum" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
      <Route path="/sifre-yenile" element={<ResetPasswordPage />} />
      <Route path="/davet" element={<AcceptInvitePage />} />
      <Route path="/eposta-dogrula" element={<VerifyEmailPage />} />
      <Route path={TERMS.path} element={<LegalPage doc={TERMS} />} />
      <Route path={PRIVACY_NOTICE.path} element={<LegalPage doc={PRIVACY_NOTICE} />} />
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
        <Route path="vardiya" element={<ShiftPlanPage />} />
        <Route path="giris-cikis" element={<AttendancePanelPage />} />
        <Route path="gorevler" element={<TasksPanelPage />} />
        <Route path="izinler" element={<LeavesPanelPage />} />
        <Route path="raporlar" element={<RequirePermission permission="REPORT_VIEW"><ReportsPage /></RequirePermission>} />
        <Route path="satislar" element={<RequirePermission permission="SALES_VIEW"><SalesPage /></RequirePermission>} />
        <Route path="personel-maliyeti" element={<RequirePermission permission="PAYROLL_VIEW"><LaborCostPage /></RequirePermission>} />
        <Route path="satis-kaynaklari" element={<RequirePermission permission="SALES_MANAGE"><SalesSourcesPage /></RequirePermission>} />
        <Route path="gizlilik" element={<PrivacyPage />} />
        <Route path="abonelik" element={<OwnerOnly><BillingPage /></OwnerOnly>} />
      </Route>
      <Route path="/m" element={<Staff><StaffHome /></Staff>} />
      <Route path="/m/giris-cikis" element={<Staff><MyAttendancePage /></Staff>} />
      <Route path="/m/vardiya" element={<Staff><MyShiftsPage /></Staff>} />
      <Route path="/m/gorevler" element={<Staff><MyTasksPage /></Staff>} />
      <Route path="/m/izin" element={<Staff><MyLeavePage /></Staff>} />
      <Route path="/m/verilerim" element={<Staff><MyDataPage /></Staff>} />
      <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
