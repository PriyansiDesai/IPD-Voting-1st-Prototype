import { Navigate, Route, Routes } from 'react-router-dom';
import VoterLayout from './layouts/VoterLayout';
import AdminLayout from './layouts/AdminLayout';
import LoginPage from './pages/LoginPage';
import PlaceholderPage from './pages/PlaceholderPage';
import NotFoundPage from './pages/NotFoundPage';
import DesignSystemPage from './pages/dev/DesignSystemPage';
import DataInspectorPage from './pages/dev/DataInspectorPage';

// Route map — see docs/MASTER_PLAN.md §14.8.
// Pages are placeholders in Phase 0 and get built out in Phases 3–4.
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />

      <Route element={<VoterLayout />}>
        <Route path="/provision" element={<PlaceholderPage title="First-time setup" phase={3} />} />
        <Route path="/sessions" element={<PlaceholderPage title="My sessions" phase={3} />} />
        <Route path="/sessions/:sessionId" element={<PlaceholderPage title="Ballot" phase={3} />} />
        <Route path="/sessions/:sessionId/casting" element={<PlaceholderPage title="Casting your vote" phase={3} />} />
        <Route path="/sessions/:sessionId/results" element={<PlaceholderPage title="Results" phase={3} />} />
        <Route path="/receipt/:voteId" element={<PlaceholderPage title="Receipt" phase={3} />} />
        <Route path="/verify" element={<PlaceholderPage title="Verify my vote" phase={3} />} />
        <Route path="/about" element={<PlaceholderPage title="How it works" phase={5} />} />
      </Route>

      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<PlaceholderPage title="Dashboard" phase={4} />} />
        <Route path="sessions" element={<PlaceholderPage title="Sessions" phase={4} />} />
        <Route path="sessions/:sessionId" element={<PlaceholderPage title="Session detail" phase={4} />} />
        <Route path="sessions/:sessionId/ledger" element={<PlaceholderPage title="Ledger" phase={4} />} />
        <Route path="ledger" element={<PlaceholderPage title="Ledger" phase={4} />} />
        <Route path="provisioning" element={<PlaceholderPage title="Provisioning tokens" phase={4} />} />
      </Route>

      {/* Component gallery (Phase A1) */}
      <Route path="/dev/ui" element={<DesignSystemPage />} />
      {/* Mock backend inspector (Phase A2) */}
      <Route path="/dev/data" element={<DataInspectorPage />} />

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
