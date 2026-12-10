import { Navigate, Route, Routes } from 'react-router-dom';
import VoterLayout from './layouts/VoterLayout';
import AdminLayout from './layouts/AdminLayout';
import LoginPage from './pages/LoginPage';
import PlaceholderPage from './pages/PlaceholderPage';
import NotFoundPage from './pages/NotFoundPage';
import ProvisionPage from './pages/voter/ProvisionPage';
import SessionsPage from './pages/voter/SessionsPage';
import BallotPage from './pages/voter/BallotPage';
import CastingPage from './pages/voter/CastingPage';
import ReceiptPage from './pages/voter/ReceiptPage';
import VerifyPage from './pages/voter/VerifyPage';
import ResultsPage from './pages/voter/ResultsPage';
import DesignSystemPage from './pages/dev/DesignSystemPage';
import DataInspectorPage from './pages/dev/DataInspectorPage';

// Route map — see docs/MASTER_PLAN.md §14.8. One job per page.
export default function App() {
  return (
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
        <Route path="/about" element={<PlaceholderPage title="How it works" phase={5} />} />
      </Route>

      {/* Admin area (A4) */}
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<PlaceholderPage title="Dashboard" phase={4} />} />
        <Route path="sessions" element={<PlaceholderPage title="Sessions" phase={4} />} />
        <Route path="sessions/:sessionId" element={<PlaceholderPage title="Session detail" phase={4} />} />
        <Route path="ledger" element={<PlaceholderPage title="Ledger" phase={4} />} />
        <Route path="security" element={<PlaceholderPage title="Key exchange health" phase={4} />} />
        <Route path="provisioning" element={<PlaceholderPage title="Provisioning" phase={4} />} />
        <Route path="audit" element={<PlaceholderPage title="Audit log" phase={4} />} />
      </Route>

      {/* Developer pages */}
      <Route path="/dev" element={<Navigate to="/dev/ui" replace />} />
      <Route path="/dev/ui" element={<DesignSystemPage />} />
      <Route path="/dev/data" element={<DataInspectorPage />} />

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
