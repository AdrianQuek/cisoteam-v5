import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Shield, Activity, Crosshair, Layers, Network, Bot, BookOpen, Brain,
  Settings, LogOut, Menu, X, Search, Cpu, Contrast, Sparkles, Send,
  CheckCircle2, AlertTriangle, HelpCircle, Users, FileText, Server,
  Building2, ChevronDown, ChevronRight, ClipboardCheck, Award, Sliders,
  FlaskConical, Cloud, FileBarChart2, FileCheck2, Briefcase, Lock, StopCircle,
} from 'lucide-react';
import { useAuth, getDefaultRouteForRole } from '../lib/auth';
import { apiFetch } from '../lib/api';
import { streamAiChat, type AiCitation } from '../lib/ai-client';

interface NavItem {
  label: string;
  to: string;
  icon: React.ReactNode;
}

interface NavGroup {
  id: string;
  title: string;
  accent: string;
  items: NavItem[];
}

const VENDOR_NAV_GROUPS: NavGroup[] = [
  {
    id: 'vendor_portal',
    title: 'Vendor Portal (Isolated)',
    accent: 'var(--accent-teal)',
    items: [
      { label: 'Overview & Scope', to: '/vendor-portal', icon: <Building2 size={16} /> },
      { label: 'Questionnaires', to: '/vendor-portal?tab=questionnaires', icon: <ClipboardCheck size={16} /> },
      { label: 'ERL Evidence Upload', to: '/vendor-portal?tab=evidence', icon: <FileCheck2 size={16} /> },
      { label: 'Deficiency Findings', to: '/vendor-portal?tab=findings', icon: <AlertTriangle size={16} /> },
      { label: 'Attestation Submit', to: '/vendor-portal?tab=attestation', icon: <Award size={16} /> },
    ],
  },
];

const ASSESSOR_NAV_GROUPS: NavGroup[] = [
  {
    id: 'assessor_portal',
    title: '3PAO Assessor Portal',
    accent: 'var(--accent-cyan)',
    items: [
      { label: 'Assessment Overview', to: '/assessor-portal', icon: <Shield size={16} /> },
      { label: 'EIT Workbench (AO)', to: '/assessor-portal?tab=eit', icon: <ClipboardCheck size={16} /> },
      { label: 'Clarification Requests', to: '/assessor-portal?tab=clarifications', icon: <HelpCircle size={16} /> },
      { label: 'Daily / Weekly Back-Briefs', to: '/assessor-portal?tab=backbriefs', icon: <FileText size={16} /> },
      { label: 'QC Gate & Certificates', to: '/assessor-portal?tab=qc', icon: <Award size={16} /> },
    ],
  },
];

const OSA_NAV_GROUPS: NavGroup[] = [
  {
    id: 'scf_grc',
    title: 'SCF Connect & GRC',
    accent: 'var(--accent-grc)',
    items: [
      { label: 'Executive Dashboard', to: '/dashboard', icon: <Shield size={16} /> },
      { label: 'SCRMS Scoping', to: '/scrms', icon: <Sliders size={16} /> },
      { label: 'SCF Controls (1,591)', to: '/controls', icon: <FileText size={16} /> },
      { label: 'Gap & Maturity', to: '/assessments', icon: <CheckCircle2 size={16} /> },
      { label: 'Policy Studio', to: '/policies', icon: <BookOpen size={16} /> },
      { label: 'ERL Workbench', to: '/erl', icon: <FileCheck2 size={16} /> },
      { label: 'EIT Audits', to: '/audits', icon: <ClipboardCheck size={16} /> },
      { label: 'Control Atlas', to: '/graph', icon: <Network size={16} /> },
      { label: 'Risks & Materiality', to: '/risks', icon: <AlertTriangle size={16} /> },
      { label: 'Assets', to: '/assets', icon: <Server size={16} /> },
      { label: 'Incidents', to: '/incidents', icon: <Activity size={16} /> },
    ],
  },
  {
    id: 'tprm_cert',
    title: 'TPRM & Certification',
    accent: 'var(--accent-teal)',
    items: [
      { label: 'TPRM & SCRM', to: '/tprm', icon: <Building2 size={16} /> },
      { label: 'SCF-CAP & 3PAO', to: '/scf-cap', icon: <Award size={16} /> },
      { label: 'Reports & Binder', to: '/reports', icon: <FileBarChart2 size={16} /> },
      { label: 'Cloud Integrations', to: '/integrations', icon: <Cloud size={16} /> },
    ],
  },
  {
    id: 'scf_labs',
    title: 'SCF Connect Labs',
    accent: 'var(--accent-cyan)',
    items: [
      { label: 'SCF Policy Mapper', to: '/labs/scf-policy-mapper', icon: <FlaskConical size={16} /> },
      { label: 'CMMC Policy Mapper', to: '/labs/cmmc-policy-mapper', icon: <FlaskConical size={16} /> },
      { label: 'CMMC Triage Buddy', to: '/labs/cmmc-triage', icon: <FlaskConical size={16} /> },
      { label: 'CMMC L1 Tool', to: '/labs/cmmc-l1', icon: <FlaskConical size={16} /> },
      { label: 'AuditGremlin (SPRS)', to: '/labs/audit-gremlin', icon: <FlaskConical size={16} /> },
      { label: 'NIST OSCAL 1.1.2 Hub', to: '/labs/oscal', icon: <FlaskConical size={16} /> },
    ],
  },
  {
    id: 'spectra_ops',
    title: 'SPECTRA Ops & Assurance',
    accent: 'var(--accent-purple)',
    items: [
      { label: 'SPECTRABlue', to: '/blue', icon: <Activity size={16} /> },
      { label: 'SPECTRARed', to: '/redteam', icon: <Crosshair size={16} /> },
      { label: 'SPECTRAPurple', to: '/purple', icon: <Layers size={16} /> },
      { label: 'ISO 27001 / 42001', to: '/programmes', icon: <BookOpen size={16} /> },
      { label: 'Learning RSI', to: '/learning', icon: <Brain size={16} /> },
      { label: 'CISOBot', to: '/assistant', icon: <Bot size={16} /> },
      { label: 'Specialist Agents', to: '/agents', icon: <Users size={16} /> },
    ],
  },
  {
    id: 'portals_admin',
    title: 'Portals & Admin',
    accent: 'var(--text-secondary)',
    items: [
      { label: 'Practitioner Portal', to: '/practitioner', icon: <Briefcase size={16} /> },
      { label: 'Vendor Portal (Preview)', to: '/vendor-portal', icon: <Building2 size={16} /> },
      { label: '3PAO Portal (Preview)', to: '/assessor-portal', icon: <Lock size={16} /> },
      { label: 'Users & RBAC', to: '/admin/users', icon: <Users size={16} /> },
      { label: 'Audit & Evidence', to: '/admin/audit-log', icon: <FileText size={16} /> },
      { label: 'Frameworks & SCF Sync', to: '/admin/frameworks', icon: <Settings size={16} /> },
      { label: 'AI Providers', to: '/admin/ai-providers', icon: <Cpu size={16} /> },
      { label: 'About CISOTeam v5', to: '/about', icon: <HelpCircle size={16} /> },
    ],
  },
];

interface PaletteResult {
  id: string;
  group: 'Routes' | 'SCF Controls (1,591)' | 'Focal Documents (270)' | 'ERLs (422)' | 'Risks & Threats';
  label: string;
  subtitle?: string;
  to: string;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  citations?: AiCitation[];
  tier?: string;
}

const TONE_COLORS: Record<string, string> = {
  emerald: '#22C55E',
  cyan: '#22D3EE',
  blue: '#38BDF8',
  violet: '#8B5CF6',
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    logout,
    activeAiBadge,
    refreshInference,
    workspaces,
    activeWorkspaceId,
    activeWorkspace,
    setActiveWorkspaceId,
    highContrast,
    toggleHighContrast,
    reducedMotion,
    toggleReducedMotion,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const isVendor = user?.role === 'vendor_user';
  const is3pao =
    user?.role === '3pao_lead_assessor' ||
    user?.role === '3pao_assessor' ||
    user?.role === '3pao_qc_reviewer';

  const navGroups = useMemo(() => {
    if (isVendor) return VENDOR_NAV_GROUPS;
    if (is3pao) return ASSESSOR_NAV_GROUPS;
    return OSA_NAV_GROUPS;
  }, [isVendor, is3pao]);

  const canSwitchWorkspace =
    !isVendor &&
    (user?.role === 'vciso_practitioner' ||
      user?.role === 'administrator' ||
      user?.role === 'ciso' ||
      workspaces.length > 1);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdActiveIdx, setCmdActiveIdx] = useState(0);
  const [remoteResults, setRemoteResults] = useState<PaletteResult[]>([]);
  const [cmdSearching, setCmdSearching] = useState(false);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMsgs, setChatMsgs] = useState<ChatMsg[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const chatAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Local role-filtered route matches
  const localRouteResults = useMemo<PaletteResult[]>(() => {
    const q = cmdQuery.trim().toLowerCase();
    const items = navGroups.flatMap((g) =>
      g.items.map((i) => ({
        id: `route:${i.to}`,
        group: 'Routes' as const,
        label: i.label,
        subtitle: g.title,
        to: i.to,
      }))
    );
    if (!q) return items.slice(0, 12);
    return items.filter((i) => `${i.label} ${i.subtitle} ${i.to}`.toLowerCase().includes(q)).slice(0, 10);
  }, [navGroups, cmdQuery]);

  // Debounced (150ms) global FTS5 search with M1 catalog fallback (blocked for vendor_user)
  useEffect(() => {
    if (!cmdOpen || isVendor) {
      setRemoteResults([]);
      return;
    }
    const q = cmdQuery.trim();
    if (q.length < 2) {
      setRemoteResults([]);
      setCmdSearching(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCmdSearching(true);
      try {
        const globalRes = await apiFetch<{
          controls?: Array<{ scf_id?: string; control_id?: string; control_name?: string; name?: string; domain_name?: string }>;
          focalDocuments?: Array<{ fdi?: string; fdn?: string; geography?: string }>;
          erls?: Array<{ erl_id?: string; artifact_name?: string; area_of_focus?: string }>;
          risks?: Array<{ risk_id?: string; risk_name?: string; risk_grouping?: string }>;
          threats?: Array<{ threat_id?: string; threat_name?: string; threat_grouping?: string }>;
        }>(`/api/search/global?q=${encodeURIComponent(q)}`);
        if (cancelled) return;
        const mapped: PaletteResult[] = [];
        for (const c of (globalRes.controls || []).slice(0, 6)) {
          const cid = c.scf_id || c.control_id || '';
          mapped.push({
            id: `ctrl:${cid}`,
            group: 'SCF Controls (1,591)',
            label: `${cid} — ${c.control_name || c.name || ''}`,
            subtitle: c.domain_name || 'SCF 2026.3',
            to: `/controls?search=${encodeURIComponent(cid)}`,
          });
        }
        for (const fd of (globalRes.focalDocuments || []).slice(0, 5)) {
          mapped.push({
            id: `fd:${fd.fdi}`,
            group: 'Focal Documents (270)',
            label: `${fd.fdi} — ${fd.fdn || ''}`,
            subtitle: fd.geography || 'Focal Document',
            to: `/controls?fdi=${encodeURIComponent(fd.fdi || '')}`,
          });
        }
        for (const erl of (globalRes.erls || []).slice(0, 4)) {
          mapped.push({
            id: `erl:${erl.erl_id}`,
            group: 'ERLs (422)',
            label: `${erl.erl_id} — ${erl.artifact_name || ''}`,
            subtitle: erl.area_of_focus || 'Evidence Request List',
            to: `/erl?q=${encodeURIComponent(erl.erl_id || '')}`,
          });
        }
        for (const r of (globalRes.risks || []).slice(0, 3)) {
          mapped.push({
            id: `rsk:${r.risk_id}`,
            group: 'Risks & Threats',
            label: `${r.risk_id} — ${r.risk_name || ''}`,
            subtitle: r.risk_grouping || 'SCF Risk Catalog',
            to: `/risks?tab=risk-catalog&q=${encodeURIComponent(r.risk_id || '')}`,
          });
        }
        for (const t of (globalRes.threats || []).slice(0, 3)) {
          mapped.push({
            id: `thr:${t.threat_id}`,
            group: 'Risks & Threats',
            label: `${t.threat_id} — ${t.threat_name || ''}`,
            subtitle: t.threat_grouping || 'SCF Threat Catalog',
            to: `/risks?tab=threat-catalog&q=${encodeURIComponent(t.threat_id || '')}`,
          });
        }
        setRemoteResults(mapped);
      } catch {
        // Fallback to M1 SCF catalog endpoints
        try {
          const [ctrlRes, fdRes] = await Promise.all([
            apiFetch<{ items: Array<{ scf_id: string; control_name: string; domain_name: string }> }>(
              `/api/grc/scf/catalog/controls?q=${encodeURIComponent(q)}&pageSize=8`
            ).catch(() => ({ items: [] })),
            apiFetch<{ items: Array<{ fdi: string; fdn: string; geography: string }> }>(
              `/api/grc/scf/focal-documents?q=${encodeURIComponent(q)}`
            ).catch(() => ({ items: [] })),
          ]);
          if (cancelled) return;
          const mapped: PaletteResult[] = [];
          for (const c of (ctrlRes.items || []).slice(0, 6)) {
            mapped.push({
              id: `ctrl:${c.scf_id}`,
              group: 'SCF Controls (1,591)',
              label: `${c.scf_id} — ${c.control_name}`,
              subtitle: c.domain_name,
              to: `/controls?search=${encodeURIComponent(c.scf_id)}`,
            });
          }
          for (const fd of (fdRes.items || []).slice(0, 5)) {
            mapped.push({
              id: `fd:${fd.fdi}`,
              group: 'Focal Documents (270)',
              label: `${fd.fdi} — ${fd.fdn}`,
              subtitle: fd.geography,
              to: `/controls?fdi=${encodeURIComponent(fd.fdi)}`,
            });
          }
          setRemoteResults(mapped);
        } catch {
          if (!cancelled) setRemoteResults([]);
        }
      } finally {
        if (!cancelled) setCmdSearching(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cmdOpen, cmdQuery, isVendor]);

  const combinedPalette = useMemo(
    () => [...localRouteResults, ...remoteResults],
    [localRouteResults, remoteResults]
  );

  useEffect(() => {
    setCmdActiveIdx(0);
  }, [cmdQuery, cmdOpen]);

  const handlePaletteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCmdActiveIdx((prev) => (combinedPalette.length ? (prev + 1) % combinedPalette.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCmdActiveIdx((prev) =>
        combinedPalette.length ? (prev - 1 + combinedPalette.length) % combinedPalette.length : 0
      );
    } else if (e.key === 'Enter' && combinedPalette[cmdActiveIdx]) {
      e.preventDefault();
      const target = combinedPalette[cmdActiveIdx];
      navigate(target.to);
      setCmdOpen(false);
      setCmdQuery('');
    } else if (e.key === 'Escape') {
      setCmdOpen(false);
    }
  };

  const sendQuickChat = async (promptText?: string) => {
    const text = (promptText ?? chatInput).trim();
    if (!text || chatLoading) return;
    setChatInput('');
    setChatMsgs((prev) => [...prev, { role: 'user', content: text }, { role: 'assistant', content: '' }]);
    setChatLoading(true);
    const controller = new AbortController();
    chatAbortRef.current = controller;

    try {
      await streamAiChat(
        {
          sessionId,
          message: text,
          pageContext: { route: location.pathname },
        },
        (accumulated) => {
          setChatMsgs((prev) => {
            const next = [...prev];
            if (next.length > 0 && next[next.length - 1].role === 'assistant') {
              next[next.length - 1] = { ...next[next.length - 1], content: accumulated };
            }
            return next;
          });
        },
        (done) => {
          if (done.sessionId) setSessionId(done.sessionId);
          setChatMsgs((prev) => {
            const next = [...prev];
            if (next.length > 0 && next[next.length - 1].role === 'assistant') {
              next[next.length - 1] = {
                role: 'assistant',
                content: done.content,
                citations: done.citations,
                tier: done.tier,
              };
            }
            return next;
          });
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setChatMsgs((prev) => {
          const next = [...prev];
          if (next.length > 0 && next[next.length - 1].role === 'assistant') {
            next[next.length - 1] = {
              role: 'assistant',
              content: `Error: ${err instanceof Error ? err.message : String(err)}`,
            };
          }
          return next;
        });
      }
    } finally {
      chatAbortRef.current = null;
      setChatLoading(false);
    }
  };

  const pillColor = TONE_COLORS[activeAiBadge.tone] || '#22C55E';
  const homeRoute = getDefaultRouteForRole(user?.role);

  const isItemActive = (to: string) => {
    const [path, query] = to.split('?');
    if (query) {
      return location.pathname === path && location.search === `?${query}`;
    }
    if (path === '/vendor-portal' || path === '/assessor-portal') {
      return location.pathname === path && !location.search;
    }
    return location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));
  };

  const citationLink = (c: AiCitation) => {
    if (c.scfId) return `/controls?search=${encodeURIComponent(c.scfId)}`;
    if (c.sourceLocator && c.sourceLocator.startsWith('/')) return c.sourceLocator;
    return '/graph';
  };

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: 'var(--bg-deep)', color: 'var(--text-primary)' }}>
      {/* Role-Scoped Collapsible Sidebar */}
      <aside
        aria-label="Primary Navigation"
        className={`flex flex-col border-r transition-all duration-150 ${sidebarOpen ? 'w-64' : 'w-0 overflow-hidden'}`}
        style={{ background: 'var(--bg-secondary)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <Link to={homeRoute} className="flex items-center gap-2.5 no-underline text-inherit">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm" style={{ background: 'linear-gradient(135deg, #2563EB, #14B8A6)' }}>
              CT
            </div>
            <div>
              <div className="font-semibold text-sm tracking-tight">CISOTeam v5.0</div>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {isVendor ? 'Vendor TPRM Portal' : is3pao ? '3PAO Assessor Portal' : 'SCF Connect + SPECTRA'}
              </div>
            </div>
          </Link>
        </div>

        {/* Workspace Switcher (OSA / Practitioner / 3PAO) */}
        {!isVendor && activeWorkspace && (
          <div className="px-3 py-2.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <label htmlFor="workspace-switcher" className="block text-[10px] uppercase tracking-wider font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
              Active Workspace ({activeWorkspace.workspace_type})
            </label>
            {canSwitchWorkspace && workspaces.length > 1 ? (
              <select
                id="workspace-switcher"
                value={activeWorkspaceId || activeWorkspace.id}
                onChange={(e) => {
                  setActiveWorkspaceId(e.target.value);
                }}
                className="w-full px-2 py-1.5 rounded bg-black/30 border text-xs text-white"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.workspace_type})
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-xs font-medium truncate px-1">{activeWorkspace.name}</div>
            )}
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
          {navGroups.map((group) => {
            const isCollapsed = Boolean(collapsedGroups[group.id]);
            return (
              <div key={group.id}>
                <button
                  type="button"
                  onClick={() => setCollapsedGroups((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                  className="w-full px-2 mb-1.5 text-[11px] font-semibold uppercase tracking-wider flex items-center justify-between bg-transparent border-0 cursor-pointer"
                  style={{ color: group.accent }}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: group.accent }} />
                    {group.title}
                  </span>
                  {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </button>
                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const active = isItemActive(item.to);
                      return (
                        <Link
                          key={item.to}
                          to={item.to}
                          className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs font-medium no-underline transition-colors"
                          style={{
                            background: active ? 'var(--bg-surface)' : 'transparent',
                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                            borderLeft: active ? `2px solid ${group.accent}` : '2px solid transparent',
                          }}
                        >
                          {item.icon}
                          <span className="truncate">{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="font-medium truncate">{user?.displayName}</div>
          <div className="flex items-center justify-between mt-1" style={{ color: 'var(--text-secondary)' }}>
            <span className="uppercase text-[10px]">{user?.role}</span>
            <button
              type="button"
              onClick={() => logout().then(() => navigate('/login'))}
              className="flex items-center gap-1 text-xs hover:underline cursor-pointer bg-transparent border-0 text-inherit"
            >
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Topbar */}
        <header
          className="h-13 px-4 flex items-center justify-between border-b shrink-0 gap-3"
          style={{ background: 'var(--bg-secondary)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Toggle sidebar"
              onClick={() => setSidebarOpen((v) => !v)}
              className="p-1.5 rounded hover:bg-white/10 bg-transparent border-0 text-inherit cursor-pointer"
            >
              {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
              CISOTeam v5 / <span style={{ color: 'var(--text-primary)' }}>{location.pathname}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="btn-secondary flex items-center gap-2 text-xs py-1 px-2.5"
              title="Open Global Command Palette (Ctrl/Cmd + K)"
            >
              <Search size={13} /> <span className="hidden sm:inline">Search</span>
              <kbd className="text-[10px] opacity-70">⌘K</kbd>
            </button>

            <button
              type="button"
              onClick={() => refreshInference(false)}
              className="badge cursor-pointer"
              style={{
                background: 'rgba(34, 197, 94, 0.12)',
                borderColor: pillColor,
                color: 'var(--text-primary)',
              }}
              title={activeAiBadge.detail}
            >
              <Cpu size={12} style={{ color: pillColor }} />
              <span>{activeAiBadge.label}</span>
            </button>

            <button
              type="button"
              onClick={toggleHighContrast}
              aria-pressed={highContrast}
              className="p-1.5 rounded hover:bg-white/10 bg-transparent border border-white/10 text-inherit cursor-pointer"
              title="Toggle High-Contrast Accessibility Mode (WCAG 2.2 AA)"
            >
              <Contrast size={15} />
            </button>

            <button
              type="button"
              onClick={toggleReducedMotion}
              aria-pressed={reducedMotion}
              className="p-1.5 rounded hover:bg-white/10 bg-transparent border border-white/10 text-inherit cursor-pointer text-[11px]"
              title="Toggle Reduced Motion"
            >
              RM
            </button>

            {!isVendor && (
              <button
                type="button"
                onClick={() => setChatOpen((v) => !v)}
                className="btn-primary flex items-center gap-1.5 text-xs py-1.5 px-3"
                style={{ background: 'linear-gradient(135deg, #8B5CF6, #2563EB)' }}
              >
                <Sparkles size={14} /> CISOBot
              </button>
            )}
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 overflow-y-auto p-5">{children}</main>
      </div>

      {/* Persistent Expandable Keyless SSE CISOBot Drawer */}
      {chatOpen && !isVendor && (
        <aside
          aria-label="CISOBot Keyless AI Assistant"
          className="w-96 max-w-full border-l flex flex-col shrink-0"
          style={{ background: 'var(--bg-secondary)', borderColor: 'var(--border-strong)' }}
        >
          <div className="p-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-semibold text-sm flex items-center gap-1.5">
                <Bot size={16} style={{ color: 'var(--accent-ai)' }} /> CISOBot · Keyless AI
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {activeAiBadge.label} · RBAC Grounded
              </div>
            </div>
            <button
              type="button"
              onClick={() => setChatOpen(false)}
              className="p-1 rounded hover:bg-white/10 bg-transparent border-0 text-inherit cursor-pointer"
              aria-label="Close CISOBot"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            {chatMsgs.length === 0 && (
              <div className="panel p-3 space-y-2">
                <div className="font-medium">3-Tier Keyless SCF 2026.3 RAG</div>
                <p style={{ color: 'var(--text-secondary)' }}>
                  Ask grounded questions about SCF 2026.3 controls, 270 Focal Documents, SCRMS DSRs, SPECTRABlue detections, SPECTRARed runs, or 3PAO readiness.
                </p>
                <div className="space-y-1.5">
                  {[
                    'Which SCF controls map to SOC 2, ISO 27001, and HIPAA MFA requirements?',
                    'Explain what SPECTRARed tested, what SPECTRABlue detected, and whether our risk exposure improved.',
                  ].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => sendQuickChat(q)}
                      className="w-full text-left p-2 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-inherit cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {chatMsgs.map((m, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-lg ${m.role === 'user' ? 'ml-6' : 'mr-2'}`}
                style={{
                  background: m.role === 'user' ? 'var(--accent-grc)' : 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div className="whitespace-pre-wrap leading-relaxed">
                  {m.content || (chatLoading && idx === chatMsgs.length - 1 ? 'Synthesizing grounded response...' : '')}
                </div>
                {m.citations && m.citations.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap gap-1">
                    {m.citations.slice(0, 6).map((c) => (
                      <Link
                        key={`${c.entityType}-${c.entityId}-${c.scfId || ''}`}
                        to={citationLink(c)}
                        onClick={() => setChatOpen(false)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 no-underline hover:underline"
                      >
                        [{c.scfId || c.aoId || c.entityType}] {(c.title || c.entityId).slice(0, 28)}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuickChat();
            }}
            className="p-3 border-t flex gap-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask CISOBot (SSE streaming, zero-key)..."
              className="flex-1 px-3 py-1.5 rounded text-xs bg-black/30 border text-white"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            {chatLoading ? (
              <button
                type="button"
                onClick={() => chatAbortRef.current?.abort()}
                className="btn-secondary px-3 py-1.5"
                title="Stop streaming"
              >
                <StopCircle size={14} />
              </button>
            ) : (
              <button type="submit" className="btn-primary px-3 py-1.5" aria-label="Send message">
                <Send size={14} />
              </button>
            )}
          </form>
        </aside>
      )}

      {/* Upgraded Role-Scoped Cmd/Ctrl+K Command Palette */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/65 p-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Global Command Palette"
            className="panel w-full max-w-2xl p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 mb-2">
              <Search size={15} style={{ color: 'var(--accent-cyan)' }} />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={handlePaletteKeyDown}
                role="combobox"
                aria-expanded="true"
                aria-controls="cmd-palette-listbox"
                aria-activedescendant={combinedPalette[cmdActiveIdx] ? `cmd-opt-${cmdActiveIdx}` : undefined}
                placeholder={
                  isVendor
                    ? 'Jump to Vendor Portal sections...'
                    : 'Search routes, 1,591 SCF controls, 270 Focal Documents, 422 ERLs, Risks/Threats...'
                }
                className="w-full px-3 py-2 rounded bg-black/30 border text-sm text-white"
                style={{ borderColor: 'var(--border-strong)' }}
              />
              {cmdSearching && <span className="text-[11px] text-cyan-300 shrink-0">Searching...</span>}
            </div>

            <div
              id="cmd-palette-listbox"
              role="listbox"
              className="max-h-96 overflow-y-auto space-y-1"
            >
              {combinedPalette.length === 0 ? (
                <div className="p-4 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  No matching routes or catalog items found.
                </div>
              ) : (
                combinedPalette.map((item, idx) => {
                  const prevGroup = idx > 0 ? combinedPalette[idx - 1].group : null;
                  const showHeader = item.group !== prevGroup;
                  const isActive = idx === cmdActiveIdx;
                  return (
                    <React.Fragment key={item.id}>
                      {showHeader && (
                        <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                          {item.group}
                        </div>
                      )}
                      <button
                        id={`cmd-opt-${idx}`}
                        role="option"
                        aria-selected={isActive}
                        type="button"
                        onMouseEnter={() => setCmdActiveIdx(idx)}
                        onClick={() => {
                          navigate(item.to);
                          setCmdOpen(false);
                          setCmdQuery('');
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded border-0 text-left text-xs text-inherit cursor-pointer"
                        style={{
                          background: isActive ? 'rgba(56, 189, 248, 0.18)' : 'transparent',
                        }}
                      >
                        <span className="truncate font-medium">{item.label}</span>
                        <span className="text-[11px] ml-2 shrink-0" style={{ color: 'var(--text-secondary)' }}>
                          {item.subtitle}
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            <div className="mt-2 pt-2 border-t flex items-center justify-between text-[10px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
              <span>↑↓ Navigate · Enter Open · Esc Close</span>
              <span>Role-Scoped FTS5 Search</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
