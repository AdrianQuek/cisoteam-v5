import React from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, getDefaultRouteForRole } from './lib/auth';
import { AppShell } from './components/AppShell';
import { SiteAccessGate } from './components/SiteAccessGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginPage } from './pages/auth/LoginPage';
import { DashboardPage } from './pages/grc/DashboardPage';
import { ControlsPage } from './pages/grc/ControlsPage';
import { ControlAtlasPage } from './pages/graph/ControlAtlasPage';
import { RisksPage, AssetsPage, IncidentsPage, AgentsPage } from './pages/grc/GrcSubPages';
import { BlueWorkspacePage } from './pages/blue/BlueWorkspacePage';
import { RedWorkspacePage } from './pages/red/RedWorkspacePage';
import { PurpleWorkspacePage } from './pages/purple/PurpleWorkspacePage';
import { IsoProgrammePage } from './pages/iso/IsoProgrammePage';
import { LearningPage } from './pages/learning/LearningPage';
import { AssistantPage } from './pages/assistant/AssistantPage';
import { AdminUsersPage, AdminAuditPage, AdminFrameworksPage, AboutPage } from './pages/admin/AdminPages';
import { PractitionerPortalPage } from './pages/portals/PractitionerPortalPage';
import { VendorPortalPage } from './pages/portals/VendorPortalPage';
import { AssessorPortalPage } from './pages/portals/AssessorPortalPage';
import { ScrmsPage } from './pages/scrms/ScrmsPage';
import { AssessmentsPage } from './pages/assessments/AssessmentsPage';
import { PoliciesPage } from './pages/policies/PoliciesPage';
import { ErlPage } from './pages/erl/ErlPage';
import { AuditsPage } from './pages/audits/AuditsPage';
import { TprmPage } from './pages/tprm/TprmPage';
import { ScfCapPage } from './pages/scf-cap/ScfCapPage';
import { IntegrationsPage } from './pages/integrations/IntegrationsPage';
import { ReportsPage } from './pages/reports/ReportsPage';
import {
  ScfPolicyMapperPage,
  CmmcPolicyMapperPage,
  CmmcTriagePage,
  CmmcL1Page,
  AuditGremlinPage,
  OscalHubPage,
} from './pages/labs/LabsPages';

const THREE_PAO_ROLES = new Set(['3pao_lead_assessor', '3pao_assessor', '3pao_qc_reviewer']);
const THREE_PAO_ALLOWED_PREFIXES = ['/assessor-portal', '/controls', '/audits', '/erl', '/scf-cap', '/about'];

const Protected: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--bg-deep)', color: 'var(--text-secondary)' }}>
        Loading CISOTeam v5.0...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Role-scoped portal isolation guards
  const path = location.pathname;
  if (user.role === 'vendor_user' && !path.startsWith('/vendor-portal')) {
    return <Navigate to="/vendor-portal" replace />;
  }
  if (
    THREE_PAO_ROLES.has(user.role) &&
    !THREE_PAO_ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
  ) {
    return <Navigate to="/assessor-portal" replace />;
  }

  return (
    <AppShell>
      <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
    </AppShell>
  );
};

const RoleHomeRedirect: React.FC = () => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-xs" style={{ background: 'var(--bg-deep)', color: 'var(--text-secondary)' }}>
        Loading CISOTeam v5.0...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getDefaultRouteForRole(user.role)} replace />;
};

const AppRouter: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  import.meta.env.VITE_STATIC_DEMO === 'true' ? <HashRouter>{children}</HashRouter> : <BrowserRouter>{children}</BrowserRouter>;

export const App: React.FC = () => (
  <ErrorBoundary>
    <SiteAccessGate>
      <AuthProvider>
        <AppRouter>
        <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<LoginPage />} />
        <Route path="/2fa" element={<LoginPage />} />

        {/* Role-Scoped Home Redirect */}
        <Route path="/" element={<RoleHomeRedirect />} />

        {/* Dedicated v5.0 Role-Scoped Portals */}
        <Route path="/practitioner" element={<Protected><PractitionerPortalPage /></Protected>} />
        <Route path="/vendor-portal" element={<Protected><VendorPortalPage /></Protected>} />
        <Route path="/vendor-portal/*" element={<Protected><VendorPortalPage /></Protected>} />
        <Route path="/assessor-portal" element={<Protected><AssessorPortalPage /></Protected>} />
        <Route path="/assessor-portal/*" element={<Protected><AssessorPortalPage /></Protected>} />

        {/* CISOTeam GRC Core + SCF Connect v5.0 Workbenches */}
        <Route path="/dashboard" element={<Protected><DashboardPage /></Protected>} />
        <Route path="/scrms" element={<Protected><ScrmsPage /></Protected>} />
        <Route path="/controls" element={<Protected><ControlsPage /></Protected>} />
        <Route path="/controls/:id" element={<Protected><ControlsPage /></Protected>} />
        <Route path="/assessments" element={<Protected><AssessmentsPage /></Protected>} />
        <Route path="/policies" element={<Protected><PoliciesPage /></Protected>} />
        <Route path="/erl" element={<Protected><ErlPage /></Protected>} />
        <Route path="/audits" element={<Protected><AuditsPage /></Protected>} />
        <Route path="/tprm" element={<Protected><TprmPage /></Protected>} />
        <Route path="/scf-cap" element={<Protected><ScfCapPage /></Protected>} />
        <Route path="/integrations" element={<Protected><IntegrationsPage /></Protected>} />
        <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
        <Route path="/graph" element={<Protected><ControlAtlasPage /></Protected>} />
        <Route path="/risks" element={<Protected><RisksPage /></Protected>} />
        <Route path="/assets" element={<Protected><AssetsPage /></Protected>} />
        <Route path="/assets/:id" element={<Protected><AssetsPage /></Protected>} />
        <Route path="/incidents" element={<Protected><IncidentsPage /></Protected>} />
        <Route path="/incidents/:id" element={<Protected><IncidentsPage /></Protected>} />
        <Route path="/agents" element={<Protected><AgentsPage /></Protected>} />
        <Route path="/agents/:id" element={<Protected><AssistantPage /></Protected>} />

        {/* SCF Connect Labs Suite (6 Apps) */}
        <Route path="/labs/scf-policy-mapper" element={<Protected><ScfPolicyMapperPage /></Protected>} />
        <Route path="/labs/cmmc-policy-mapper" element={<Protected><CmmcPolicyMapperPage /></Protected>} />
        <Route path="/labs/cmmc-triage" element={<Protected><CmmcTriagePage /></Protected>} />
        <Route path="/labs/cmmc-l1" element={<Protected><CmmcL1Page /></Protected>} />
        <Route path="/labs/audit-gremlin" element={<Protected><AuditGremlinPage /></Protected>} />
        <Route path="/labs/oscal" element={<Protected><OscalHubPage /></Protected>} />

        {/* SPECTRABlue */}
        <Route path="/blue" element={<Protected><BlueWorkspacePage /></Protected>} />
        <Route path="/blue/*" element={<Protected><BlueWorkspacePage /></Protected>} />

        {/* SPECTRARed */}
        <Route path="/redteam" element={<Protected><RedWorkspacePage /></Protected>} />
        <Route path="/redteam/*" element={<Protected><RedWorkspacePage /></Protected>} />

        {/* SPECTRAPurple + legacy /purpleteam redirects */}
        <Route path="/purple" element={<Protected><PurpleWorkspacePage /></Protected>} />
        <Route path="/purple/*" element={<Protected><PurpleWorkspacePage /></Protected>} />
        <Route path="/purpleteam" element={<Navigate to="/purple" replace />} />
        <Route path="/purpleteam/*" element={<Navigate to="/purple" replace />} />

        {/* ISO 27001 / 42001 Programmes */}
        <Route path="/programmes" element={<Protected><IsoProgrammePage /></Protected>} />
        <Route path="/programmes/*" element={<Protected><IsoProgrammePage /></Protected>} />

        {/* Learning Control Centre (RSI-0..9) */}
        <Route path="/learning" element={<Protected><LearningPage /></Protected>} />

        {/* AI Assistant */}
        <Route path="/assistant" element={<Protected><AssistantPage /></Protected>} />
        <Route path="/assistant/conversations/:id" element={<Protected><AssistantPage /></Protected>} />

        {/* Administration */}
        <Route path="/admin/users" element={<Protected><AdminUsersPage /></Protected>} />
        <Route path="/admin/audit-log" element={<Protected><AdminAuditPage /></Protected>} />
        <Route path="/admin/frameworks" element={<Protected><AdminFrameworksPage /></Protected>} />
        <Route path="/admin/ai-providers" element={<Protected><AssistantPage /></Protected>} />
        <Route path="/admin/redteam-policy" element={<Protected><RedWorkspacePage /></Protected>} />
        <Route path="/admin/blue-integrations" element={<Protected><BlueWorkspacePage /></Protected>} />
        <Route path="/admin/localization" element={<Protected><AboutPage /></Protected>} />
        <Route path="/settings" element={<Protected><AboutPage /></Protected>} />
        <Route path="/about" element={<Protected><AboutPage /></Protected>} />

          <Route path="*" element={<RoleHomeRedirect />} />
        </Routes>
        </AppRouter>
      </AuthProvider>
    </SiteAccessGate>
  </ErrorBoundary>
);
