import { Navigate, Route, Routes } from 'react-router-dom';
import VoterLayout from './layouts/VoterLayout';
import AdminLayout from './layouts/AdminLayout';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import ScrollToTop from './components/ScrollToTop';
import AboutPage from './pages/voter/AboutPage';
import ProvisionPage from './pages/voter/ProvisionPage';
import SessionsPage from './pages/voter/SessionsPage';
import BallotPage from './pages/voter/BallotPage';
import CastingPage from './pages/voter/CastingPage';
import ReceiptPage from './pages/voter/ReceiptPage';
import VerifyPage from './pages/voter/VerifyPage';
import ResultsPage from './pages/voter/ResultsPage';
import DashboardPage from './pages/admin/DashboardPage';
import SessionsListPage from './pages/admin/SessionsListPage';
import SessionDetailPage from './pages/admin/SessionDetailPage';
import LedgerPage from './pages/admin/LedgerPage';
import SecurityPage from './pages/admin/SecurityPage';
import ProvisioningPage from './pages/admin/ProvisioningPage';
import AuditLogPage from './pages/admin/AuditLogPage';
import DesignSystemPage from './pages/dev/DesignSystemPage';
import DataInspectorPage from './pages/dev/DataInspectorPage';

// Route map — see docs/MASTER_PLAN.md §14.8. One job per page.
export default function App() {
  return (
    <>
    <ScrollToTop />
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/provision" element={<ProvisionPage />} />

      {/* Voter area (A3) */}
      <Route element={<VoterLayout />}>
        <Route path="/sessions" element={<SessionsPage />} />
        <Route path="/sessions/:sessionId" element={<BallotPage />} />
        <Route path="/sessions/:sessionId/casting" element={<CastingPage />} />
        <Route path="/sessions/:sessionId/results" element={<ResultsPage />} />
        <Route path="/receipt/:voteId" element={<ReceiptPage />} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/about" element={<AboutPage />} />
      </Route>

      {/* Admin area (A4) */}
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="sessions" element={<SessionsListPage />} />
        <Route path="sessions/:sessionId" element={<SessionDetailPage />} />
        <Route path="ledger" element={<LedgerPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="provisioning" element={<ProvisioningPage />} />
        <Route path="audit" element={<AuditLogPage />} />
      </Route>

      {/* Developer pages — only in `npm run dev`, never in production builds */}
      {import.meta.env.DEV && (
        <>
          <Route path="/dev" element={<Navigate to="/dev/ui" replace />} />
          <Route path="/dev/ui" element={<DesignSystemPage />} />
          <Route path="/dev/data" element={<DataInspectorPage />} />
        </>
      )}

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </>
  );
}
