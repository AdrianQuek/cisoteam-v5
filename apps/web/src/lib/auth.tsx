import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import {
  apiFetch,
  getStoredToken,
  setStoredToken,
  getActiveWorkspaceId as getStoredWorkspaceId,
  setActiveWorkspaceId as setStoredWorkspaceId,
} from './api';
import {
  detectChromeLanguageModel,
  resolveActiveAiTier,
  type ActiveAiTierBadge,
  type ChromeLanguageModelStatus,
  type ServerAiStatus,
} from './ai-client';

const CONTRAST_KEY = 'cisoteam_v5_high_contrast';
const REDUCED_MOTION_KEY = 'cisoteam_v5_reduced_motion';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  accountType: string;
  role: string;
  permissions: string[];
  totpEnabled: boolean;
}

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  workspace_type: 'osa' | 'client' | 'vendor_portal' | '3pao_assessment';
  parent_workspace_id?: string | null;
  industry?: string;
  bls_size_tier?: string;
  status?: string;
  member_role?: string;
  is_primary?: number;
}

export interface LocalInferenceStatus extends ServerAiStatus {
  state?: 'local_endpoint_configured' | 'local_model_verified' | 'unavailable' | 'test_fixture' | 'tier3_ready' | string;
}

export function getDefaultRouteForRole(role?: string): string {
  switch (role) {
    case 'vendor_user':
      return '/vendor-portal';
    case '3pao_lead_assessor':
    case '3pao_assessor':
    case '3pao_qc_reviewer':
      return '/assessor-portal';
    case 'vciso_practitioner':
      return '/practitioner';
    default:
      return '/dashboard';
  }
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  inferenceStatus: LocalInferenceStatus | null;
  chromeAiStatus: ChromeLanguageModelStatus | null;
  activeAiBadge: ActiveAiTierBadge;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  activeWorkspace: WorkspaceSummary | null;
  setActiveWorkspaceId: (id: string) => void;
  switchWorkspace: (id: string) => void;
  refreshWorkspaces: () => Promise<void>;
  highContrast: boolean;
  reducedMotion: boolean;
  toggleHighContrast: () => void;
  toggleReducedMotion: () => void;
  login: (email: string, password: string) => Promise<{ requiresMfa: boolean; user: UserProfile }>;
  logout: () => Promise<void>;
  refreshInference: (probe?: boolean) => Promise<void>;
  hasPerm: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [inferenceStatus, setInferenceStatus] = useState<LocalInferenceStatus | null>({
    state: 'tier3_ready',
    activeTier: 'tier3_scf_engine',
    zeroKeyMode: true,
    tiers: {
      tier3ScfEngine: { available: true, active: true, ftsIndexed: true, controlsCount: 1591 },
    },
  });
  const [chromeAiStatus, setChromeAiStatus] = useState<ChromeLanguageModelStatus | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState<string | null>(() => getStoredWorkspaceId());

  const [highContrast, setHighContrast] = useState<boolean>(() => localStorage.getItem(CONTRAST_KEY) === 'true');
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => localStorage.getItem(REDUCED_MOTION_KEY) === 'true');

  const setActiveWorkspaceId = useCallback((id: string) => {
    setStoredWorkspaceId(id);
    setActiveWorkspaceIdState(id);
    window.dispatchEvent(new CustomEvent('cisoteam:workspace-changed', { detail: { workspaceId: id } }));
  }, []);

  const switchWorkspace = setActiveWorkspaceId;

  const refreshWorkspaces = useCallback(async () => {
    try {
      const res = await apiFetch<{
        activeWorkspaceId?: string;
        items: WorkspaceSummary[];
      }>('/api/workspaces');
      const items = Array.isArray(res.items) ? res.items : [];
      setWorkspaces(items);

      const stored = getStoredWorkspaceId();
      const validStored = stored && items.some((w) => w.id === stored) ? stored : null;
      const chosen = validStored || res.activeWorkspaceId || items[0]?.id || null;
      if (chosen) {
        setStoredWorkspaceId(chosen);
        setActiveWorkspaceIdState(chosen);
      }
    } catch {
      // Gracefully handle 403/404 or unauthenticated state
    }
  }, []);

  const refreshInference = useCallback(async (probe = false) => {
    detectChromeLanguageModel()
      .then(setChromeAiStatus)
      .catch(() => {});

    try {
      const st = await apiFetch<LocalInferenceStatus>(probe ? '/api/ai/probe' : '/api/ai/status', {
        method: probe ? 'POST' : 'GET',
      });
      setInferenceStatus({
        ...st,
        zeroKeyMode: st.zeroKeyMode ?? true,
        tiers: {
          ...st.tiers,
          tier3ScfEngine: st.tiers?.tier3ScfEngine ?? { available: true, active: true, ftsIndexed: true, controlsCount: 1591 },
        },
      });
    } catch {
      try {
        const fallback = await apiFetch<LocalInferenceStatus>('/api/ai/provider-status');
        setInferenceStatus({
          ...fallback,
          zeroKeyMode: true,
          tiers: {
            ...fallback.tiers,
            tier3ScfEngine: { available: true, active: true, ftsIndexed: true, controlsCount: 1591 },
          },
        });
      } catch {
        setInferenceStatus({
          state: 'tier3_ready',
          activeTier: 'tier3_scf_engine',
          zeroKeyMode: true,
          tiers: {
            tier3ScfEngine: { available: true, active: true, ftsIndexed: true, controlsCount: 1591 },
          },
        });
      }
    }
  }, []);

  useEffect(() => {
    detectChromeLanguageModel()
      .then(setChromeAiStatus)
      .catch(() => {});

    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiFetch<{ user: UserProfile }>('/api/auth/me')
      .then(async (res) => {
        setUser(res.user);
        await Promise.all([refreshWorkspaces(), refreshInference(false)]);
      })
      .catch(() => {
        setStoredToken(null);
        setStoredWorkspaceId(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [refreshInference, refreshWorkspaces]);

  useEffect(() => {
    localStorage.setItem(CONTRAST_KEY, highContrast ? 'true' : 'false');
    document.documentElement.setAttribute('data-contrast', highContrast ? 'high' : 'normal');
  }, [highContrast]);

  useEffect(() => {
    localStorage.setItem(REDUCED_MOTION_KEY, reducedMotion ? 'true' : 'false');
    document.documentElement.setAttribute('data-reduced-motion', reducedMotion ? 'true' : 'false');
  }, [reducedMotion]);

  const login = async (email: string, password: string) => {
    // Clear any stale workspace header from previous user before login
    setStoredWorkspaceId(null);
    setActiveWorkspaceIdState(null);

    const res = await apiFetch<{ token: string; user: UserProfile; requiresMfa: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setStoredToken(res.token);
    setUser(res.user);
    await Promise.all([refreshWorkspaces(), refreshInference(false)]);
    return { requiresMfa: res.requiresMfa, user: res.user };
  };

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredToken(null);
    setStoredWorkspaceId(null);
    setActiveWorkspaceIdState(null);
    setWorkspaces([]);
    setUser(null);
  };

  const hasPerm = (perm: string) => Boolean(user?.permissions.includes(perm));

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null,
    [workspaces, activeWorkspaceId]
  );

  const activeAiBadge = useMemo(
    () => resolveActiveAiTier(inferenceStatus, chromeAiStatus),
    [inferenceStatus, chromeAiStatus]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        inferenceStatus,
        chromeAiStatus,
        activeAiBadge,
        workspaces,
        activeWorkspaceId: activeWorkspace?.id ?? activeWorkspaceId,
        activeWorkspace,
        setActiveWorkspaceId,
        switchWorkspace,
        refreshWorkspaces,
        highContrast,
        reducedMotion,
        toggleHighContrast: () => setHighContrast((v) => !v),
        toggleReducedMotion: () => setReducedMotion((v) => !v),
        login,
        logout,
        refreshInference,
        hasPerm,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
