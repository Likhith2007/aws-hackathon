import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { ThemeProvider } from './ui/theme';
import { ToastProvider } from './ui/toast';
import { LoginPage } from './pages/LoginPage';
import { SetPasswordPage } from './pages/SetPasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { DevicesPage } from './pages/DevicesPage';
import { DeviceDetailPage } from './pages/DeviceDetailPage';
import { AppsPage } from './pages/AppsPage';
import { GroupPoliciesPage } from './pages/GroupPoliciesPage';
import { BucketsPage } from './pages/BucketsPage';
import { DepartmentDetailPage } from './pages/DepartmentDetailPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { ExceptionsPage } from './pages/ExceptionsPage';
import { EnrollPage } from './pages/EnrollPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/set-password" element={<SetPasswordPage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/devices" element={<DevicesPage />} />
              <Route path="/devices/:id" element={<DeviceDetailPage />} />
              <Route path="/apps" element={<AppsPage />} />
              <Route path="/group-policies" element={<GroupPoliciesPage />} />
              <Route path="/buckets" element={<BucketsPage />} />
              <Route path="/buckets/:id" element={<DepartmentDetailPage />} />
              <Route path="/approvals" element={<ApprovalsPage />} />
              <Route path="/exceptions" element={<ExceptionsPage />} />
              <Route path="/enroll" element={<EnrollPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
