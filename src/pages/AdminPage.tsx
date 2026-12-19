import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BadgeCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Scale,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, FeaturePermissionMode, MainAppPage, RoleDefinition, UnclaimedNewsItem, WebsiteFeatureInfo } from '../types';
import { AdminUnclaimedNewsPanel } from '../components/AdminUnclaimedNewsPanel';

interface AdminPageProps {
  onNavigate: (page: MainAppPage) => void;
}

interface AdminSession {
  username: string;
  role: string;
}

interface AdminActionOption {
  value: string;
  label: string;
}

type WebsiteFeature = WebsiteFeatureInfo;
type CustomRole = RoleDefinition;

type UserFilter = 'all' | 'unverified_pros' | 'verified_pros' | 'citizens' | 'suspended';
type AdminPanelView = 'users' | 'create_role' | 'unclaimed_news' | 'audit_logs';

interface AuditLogEntry {
  id: string;
  timestamp: number;
  actor: string;
  role: string;
  action: string;
  target: string;
  details: string;
  ip?: string;
}

function formatTimestamp(epoch?: number): string {
  if (!epoch || epoch <= 0) return '—';
  try {
    return new Date(epoch * 1000).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const AdminPage: React.FC<AdminPageProps> = ({ onNavigate }) => {
  const [admin, setAdmin] = useState<AdminSession | null>(null);
  const [adminExpiresAt, setAdminExpiresAt] = useState<number | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [panelView, setPanelView] = useState<AdminPanelView>('users');
  const [unclaimedItems, setUnclaimedItems] = useState<UnclaimedNewsItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditQuery, setAuditQuery] = useState('');
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [actions, setActions] = useState<AdminActionOption[]>([]);
  const [roles, setRoles] = useState<CustomRole[]>([]);
  const [availableFeatures, setAvailableFeatures] = useState<WebsiteFeature[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const [filterMode, setFilterMode] = useState<UserFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [chosenAction, setChosenAction] = useState('');
  const [badgeOfProfession, setBadgeOfProfession] = useState('');
  const [runningAction, setRunningAction] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [inspectedUser, setInspectedUser] = useState<AuthUser | null>(null);

  // Create / Edit Role form state
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleName, setRoleName] = useState('');
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [featurePermissions, setFeaturePermissions] = useState<Record<string, FeaturePermissionMode>>({});
  const [requiresVerification, setRequiresVerification] = useState(false);
  const [bulkPermissionAction, setBulkPermissionAction] = useState<string>('');
  const [savingRole, setSavingRole] = useState(false);
  const [roleError, setRoleError] = useState('');

  // Always require fresh sign-in whenever entering or leaving the Admin Panel
  useEffect(() => {
    void fetch('/api/admin/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    return () => {
      void fetch('/api/admin/logout', {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
      }).catch(() => {});
    };
  }, []);

  const fetchAdminData = async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch('/api/admin/users', { credentials: 'include' });
      if (res.status === 401) {
        setAdmin(null);
        setAdminExpiresAt(null);
        setLoginError('Admin session expired. Please log in again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setUsers(Array.isArray(data.users) ? data.users : []);
        if (Array.isArray(data.actions)) setActions(data.actions);
        if (Array.isArray(data.roles)) setRoles(data.roles);
        if (Array.isArray(data.available_features)) setAvailableFeatures(data.available_features);
      } else {
        setFeedback({ kind: 'error', text: data?.detail || 'Could not load users from Neo4j.' });
      }
      void fetch('/api/admin/review-queue/items', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((rq) => {
          if (rq && Array.isArray(rq.items)) setUnclaimedItems(rq.items);
        })
        .catch(() => {});
    } catch {
      setFeedback({ kind: 'error', text: 'Unable to reach admin API.' });
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (!admin || !adminExpiresAt) return;
    const msLeft = adminExpiresAt * 1000 - Date.now();
    const expireLogout = () => {
      void fetch('/api/admin/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
      setAdmin(null);
      setAdminExpiresAt(null);
      setUsers([]);
      setSelectedIds([]);
      setLoginError('Admin session expired. Please log in again.');
    };
    if (msLeft <= 0) {
      expireLogout();
      return;
    }
    const id = window.setTimeout(expireLogout, Math.min(msLeft, 2_147_000_000));
    return () => window.clearTimeout(id);
  }, [admin, adminExpiresAt]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    if (!username.trim() || !password) {
      setLoginError('Please enter both username and password.');
      return;
    }
    setLoggingIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data?.detail || 'Please enter the correct username and password for a staff account.');
        return;
      }
      setAdmin(data.admin as AdminSession);
      setAdminExpiresAt(typeof data.expires_at === 'number' ? data.expires_at : null);
      setUsername('');
      setPassword('');
      setFeedback(null);
      await fetchAdminData();
    } catch {
      setLoginError('Unable to reach administration backend.');
    } finally {
      setLoggingIn(false);
    }
  };

  const fetchAuditLogs = async (query = auditQuery) => {
    setLoadingAudit(true);
    try {
      const qs = new URLSearchParams({ limit: '200' });
      if (query.trim()) qs.set('q', query.trim());
      const res = await fetch(`/api/admin/audit-logs?${qs.toString()}`, { credentials: 'include' });
      if (res.status === 401) {
        setAdmin(null);
        setAdminExpiresAt(null);
        setLoginError('Admin session expired. Please log in again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.logs)) {
        setAuditLogs(data.logs as AuditLogEntry[]);
      }
    } catch {
      setFeedback({ kind: 'error', text: 'Unable to load audit logs.' });
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'include' });
    } catch {}
    setAdmin(null);
    setAdminExpiresAt(null);
    setUsers([]);
    setRoles([]);
    setSelectedIds([]);
    setInspectedUser(null);
    setFeedback(null);
  };

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return users.filter((u) => {
      if (filterMode === 'unverified_pros' && !(u.is_journalist && !u.professional_verified)) return false;
      if (filterMode === 'verified_pros' && !u.professional_verified) return false;
      if (filterMode === 'citizens' && (u.is_journalist || u.professional_verified)) return false;
      if (filterMode === 'suspended' && u.account_status !== 'suspended') return false;
      if (!q) return true;
      return [
        u.name,
        u.email,
        u.role,
        u.profession,
        u.assigned_badge,
        u.organization,
        u.location,
        u.phone_number,
        u.id,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q));
    });
  }, [users, filterMode, searchTerm]);

  // Pre-fill profession badge when admin selects unverified/professional user(s)
  useEffect(() => {
    if (!chosenAction.startsWith('assign_role:') || chosenAction === 'assign_role:role_general_citizen') {
      return;
    }
    if (badgeOfProfession.trim()) return;
    const firstMatch = users.find((u) => selectedIds.includes(u.id) && (u.profession || u.assigned_badge));
    if (firstMatch) {
      setBadgeOfProfession(firstMatch.assigned_badge || firstMatch.profession || '');
    }
  }, [selectedIds, chosenAction, users]);

  const allVisibleSelected =
    filteredUsers.length > 0 && filteredUsers.every((u) => selectedIds.includes(u.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(filteredUsers.map((u) => u.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set(selectedIds);
      filteredUsers.forEach((u) => merged.add(u.id));
      setSelectedIds(Array.from(merged));
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleFeature = (featureId: string) => {
    setSelectedFeatures((prev) => {
      const exists = prev.includes(featureId);
      if (exists) {
        return prev.filter((f) => f !== featureId);
      }
      setFeaturePermissions((curr) =>
        curr[featureId] ? curr : { ...curr, [featureId]: 'view_edit' },
      );
      return [...prev, featureId];
    });
  };

  const setIndividualFeaturePermission = (featureId: string, mode: FeaturePermissionMode) => {
    setFeaturePermissions((curr) => ({ ...curr, [featureId]: mode }));
    setSelectedFeatures((prev) => (prev.includes(featureId) ? prev : [...prev, featureId]));
  };

  const handleApplyPermissionAction = () => {
    setRoleError('');
    if (!bulkPermissionAction) {
      setRoleError('Select a permission option from the Permission dropdown first.');
      return;
    }
    const [mode, scope] = bulkPermissionAction.split(':') as [FeaturePermissionMode, 'all' | 'selected'];
    if (scope === 'all') {
      const allIds = availableFeatures.map((f) => f.id);
      const nextPerms: Record<string, FeaturePermissionMode> = {};
      allIds.forEach((fid) => {
        nextPerms[fid] = mode;
      });
      setSelectedFeatures(allIds);
      setFeaturePermissions((curr) => ({ ...curr, ...nextPerms }));
      return;
    }
    if (selectedFeatures.length === 0) {
      setRoleError('Check one or more individual features below first, or select an "All features" option.');
      return;
    }
    setFeaturePermissions((curr) => {
      const next = { ...curr };
      selectedFeatures.forEach((fid) => {
        next[fid] = mode;
      });
      return next;
    });
  };

  const openCreateRoleForm = () => {
    setRoleError('');
    setEditingRoleId(null);
    setRoleName('');
    setSelectedFeatures([]);
    setFeaturePermissions({});
    setRequiresVerification(false);
    setBulkPermissionAction('');
    setPanelView('create_role');
  };

  const openEditRoleForm = (r: CustomRole) => {
    setRoleError('');
    setEditingRoleId(r.id);
    setRoleName(r.name);
    const feats = Array.isArray(r.features) ? [...r.features] : [];
    const nextPerms: Record<string, FeaturePermissionMode> = {};
    feats.forEach((fid) => {
      nextPerms[fid] = r.feature_permissions?.[fid] === 'view' ? 'view' : 'view_edit';
    });
    setSelectedFeatures(feats);
    setFeaturePermissions(nextPerms);
    setRequiresVerification(Boolean(r.requires_verification || r.id === 'role_professional_journalist'));
    setBulkPermissionAction('');
    setPanelView('create_role');
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setRoleError('');
    if (roleName.trim().length < 2) {
      setRoleError('Enter a role name (at least 2 characters).');
      return;
    }
    if (selectedFeatures.length === 0) {
      setRoleError('Select at least one website feature for this role.');
      return;
    }
    const payloadPermissions: Record<string, FeaturePermissionMode> = {};
    selectedFeatures.forEach((fid) => {
      payloadPermissions[fid] = featurePermissions[fid] === 'view' ? 'view' : 'view_edit';
    });
    setSavingRole(true);
    try {
      const endpoint = editingRoleId
        ? `/api/admin/roles/${encodeURIComponent(editingRoleId)}`
        : '/api/admin/roles';
      const method = editingRoleId ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: roleName.trim(),
          features: selectedFeatures,
          feature_permissions: payloadPermissions,
          requires_verification: requiresVerification,
        }),
      });
      if (res.status === 401) {
        setAdmin(null);
        setAdminExpiresAt(null);
        setLoginError('Admin session expired. Please log in again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRoleError(data?.detail || 'Could not save role.');
        return;
      }
      if (Array.isArray(data.roles)) setRoles(data.roles);
      if (Array.isArray(data.actions)) setActions(data.actions);
      const saved = data.role as CustomRole;
      setChosenAction(`assign_role:${saved.id}`);
      setEditingRoleId(null);
      setRoleName('');
      setSelectedFeatures([]);
      setFeaturePermissions({});
      setRequiresVerification(false);
      setBulkPermissionAction('');
      setPanelView('users');
      setFeedback({
        kind: 'success',
        text: `Role "${saved.name}" (${saved.features.length} features) saved to Neo4j and updated in the Action dropdown.`,
      });
    } catch {
      setRoleError('Unable to reach backend to save role.');
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role: CustomRole) => {
    if (!window.confirm(`Delete custom role "${role.name}"?`)) return;
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(role.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.status === 401) {
        setAdmin(null);
        setAdminExpiresAt(null);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.roles)) setRoles(data.roles);
        if (Array.isArray(data.actions)) setActions(data.actions);
        if (chosenAction === `assign_role:${role.id}`) setChosenAction('');
        setFeedback({ kind: 'success', text: `Deleted role "${role.name}".` });
      }
    } catch {}
  };

  const handleRunAction = async () => {
    setFeedback(null);
    if (!chosenAction) {
      setFeedback({ kind: 'error', text: 'Select an action from the dropdown first.' });
      return;
    }
    if (selectedIds.length === 0) {
      setFeedback({ kind: 'error', text: 'Select at least one user row using the checkboxes.' });
      return;
    }
    if (
      chosenAction === 'delete_users' &&
      !window.confirm(`Delete ${selectedIds.length} selected user account(s) from Neo4j permanently?`)
    ) {
      return;
    }

    setRunningAction(true);
    try {
      const payloadBody: { user_ids: string[]; action: string; assigned_badge?: string } = {
        user_ids: selectedIds,
        action: chosenAction,
      };
      if (chosenAction.startsWith('assign_role:') && badgeOfProfession.trim()) {
        payloadBody.assigned_badge = badgeOfProfession.trim();
      }
      const res = await fetch('/api/admin/users/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payloadBody),
      });
      if (res.status === 401) {
        setAdmin(null);
        setAdminExpiresAt(null);
        setLoginError('Admin session expired. Please log in again.');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'error', text: data?.detail || 'Action could not be executed.' });
        return;
      }
      const nextUsers: AuthUser[] = Array.isArray(data.users) ? data.users : [];
      setUsers(nextUsers);
      setSelectedIds([]);
      setBadgeOfProfession('');
      if (inspectedUser) {
        const refreshed = nextUsers.find((u) => u.id === inspectedUser.id) || null;
        setInspectedUser(refreshed);
      }
      const actionLabel = actions.find((a) => a.value === chosenAction)?.label || chosenAction;
      setFeedback({
        kind: 'success',
        text: `Executed "${actionLabel}" on ${data.affected ?? 0} user account(s).`,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'Unable to execute action cleanly.' });
    } finally {
      setRunningAction(false);
    }
  };

  // ── Classic Django Admin Login Screen (enforced every visit) ─────────────
  if (!admin) {
    return (
      <div className="min-h-screen bg-[#f8f8f8] text-[#333333] flex flex-col font-sans">
        <header className="bg-[#417690] text-white px-6 py-3 flex items-center justify-between">
          <span className="text-[20px] font-light tracking-tight text-[#f5dd5d]">
            TruthLens administration
          </span>
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="text-xs uppercase tracking-wider text-white/90 hover:text-white underline cursor-pointer"
          >
            View site
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-[390px] bg-white border border-[#dddddd] rounded shadow-sm overflow-hidden">
            <div className="bg-[#417690] px-5 py-3 text-white text-[15px] font-normal">
              TruthLens Django Admin
            </div>

            <form onSubmit={handleLogin} className="p-6 space-y-4">
              {loginError && (
                <div
                  role="alert"
                  className="rounded border border-[#ba2121]/40 bg-[#ffefef] px-3 py-2 text-[13px] text-[#ba2121] flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="dj-user" className="block text-[13px] font-semibold text-[#333333]">
                  Username:
                </label>
                <input
                  id="dj-user"
                  type="text"
                  autoComplete="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full px-3 py-2 border border-[#cccccc] rounded text-[14px] text-[#111111] bg-white focus:outline-none focus:border-[#417690]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="dj-pass" className="block text-[13px] font-semibold text-[#333333]">
                  Password:
                </label>
                <div className="relative">
                  <input
                    id="dj-pass"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 pr-9 border border-[#cccccc] rounded text-[14px] text-[#111111] bg-white focus:outline-none focus:border-[#417690]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#666666] hover:text-[#111111] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('home')}
                  className="text-[12px] text-[#417690] hover:underline cursor-pointer"
                >
                  Back to TruthLens
                </button>
                <button
                  type="submit"
                  disabled={loggingIn}
                  className="px-5 py-2 rounded bg-[#417690] hover:bg-[#205067] disabled:opacity-60 text-white text-[13px] font-medium cursor-pointer transition-colors"
                >
                  {loggingIn ? 'Logging in...' : 'Log in'}
                </button>
              </div>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // ── Classic Django Admin Authenticated Dashboard ─────────────────────────
  const counts = {
    all: users.length,
    unverified_pros: users.filter((u) => u.is_journalist && !u.professional_verified).length,
    verified_pros: users.filter((u) => Boolean(u.professional_verified)).length,
    citizens: users.filter((u) => !u.is_journalist && !u.professional_verified).length,
    suspended: users.filter((u) => u.account_status === 'suspended').length,
  };

  return (
    <div className="min-h-screen bg-[#f8f8f8] text-[#333333] flex flex-col font-sans">
      {/* Top Django Admin Header */}
      <header className="bg-[#417690] text-white px-5 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[20px] font-light tracking-tight text-[#f5dd5d]">
          TruthLens administration
        </span>
        <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider">
          <span className="text-[#ffc]">
            Welcome, <strong className="font-semibold">{admin.username}</strong>.
          </span>
          <span>/</span>
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="hover:underline cursor-pointer"
          >
            View site
          </button>
          <span>/</span>
          <button
            type="button"
            onClick={handleLogout}
            className="hover:underline cursor-pointer"
          >
            Log out
          </button>
        </div>
      </header>

      {/* Breadcrumbs */}
      <div className="bg-[#79aec8] text-white px-5 sm:px-8 py-2 text-[13px] flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setPanelView('users');
            setFilterMode('all');
          }}
          className="hover:underline cursor-pointer"
        >
          Home
        </button>
        <span className="text-white/75">›</span>
        <span>Authentication and Authorization</span>
        <span className="text-white/75">›</span>
        <span>
          {panelView === 'create_role'
            ? 'Roles › Add / Edit role'
            : panelView === 'unclaimed_news'
            ? 'Content & Review › Unclaimed News'
            : 'Users'}
        </span>
      </div>

      {/* Main Split: Left Side Panel + Main Content */}
      <div className="flex-1 px-5 sm:px-8 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Side Panel: Users Container & Role Creation */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
            <div className="bg-[#79aec8] text-white px-3.5 py-2 text-[12px] font-semibold uppercase tracking-wider">
              Authentication and Authorization
            </div>
            <div className="divide-y divide-[#eeeeee]">
              <button
                type="button"
                onClick={() => {
                  setPanelView('users');
                  setFilterMode('all');
                }}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left text-[13px] cursor-pointer transition-colors ${
                  panelView === 'users' && filterMode === 'all'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#447e9b]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#417690]" />
                  <span>Users</span>
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#417690]/10 text-[#205067]">
                  {counts.all}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPanelView('users');
                  setFilterMode('unverified_pros');
                }}
                className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                  panelView === 'users' && filterMode === 'unverified_pros'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#555555]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#ba2121]" />
                  <span>Unverified Professionals</span>
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${
                    counts.unverified_pros > 0
                      ? 'bg-[#ffefef] text-[#ba2121]'
                      : 'text-[#666666]'
                  }`}
                >
                  {counts.unverified_pros}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPanelView('users');
                  setFilterMode('verified_pros');
                }}
                className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                  panelView === 'users' && filterMode === 'verified_pros'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#555555]'
                }`}
              >
                <span>Verified Professionals</span>
                <span className="text-[11px] text-[#666666]">{counts.verified_pros}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPanelView('users');
                  setFilterMode('citizens');
                }}
                className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                  panelView === 'users' && filterMode === 'citizens'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#555555]'
                }`}
              >
                <span>General Citizens</span>
                <span className="text-[11px] text-[#666666]">{counts.citizens}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPanelView('users');
                  setFilterMode('suspended');
                }}
                className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                  panelView === 'users' && filterMode === 'suspended'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#555555]'
                }`}
              >
                <span>Suspended Accounts</span>
                <span className="text-[11px] text-[#666666]">{counts.suspended}</span>
              </button>
            </div>
          </div>

          {/* Roles Side Panel Container + Create Role Button */}
          <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
            <div className="bg-[#79aec8] text-white px-3.5 py-2 flex items-center justify-between">
              <span className="text-[12px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />
                <span>Roles ({roles.length})</span>
              </span>
              <button
                type="button"
                onClick={openCreateRoleForm}
                className="px-2.5 py-1 rounded bg-[#417690] hover:bg-[#205067] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span>Create role</span>
              </button>
            </div>

            <div className="p-3 space-y-2 text-[12.5px]">
              <button
                type="button"
                onClick={openCreateRoleForm}
                className={`w-full py-2 px-3 rounded border text-left font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  panelView === 'create_role' && !editingRoleId
                    ? 'border-[#417690] bg-[#edf5f9] text-[#205067]'
                    : 'border-[#cccccc] bg-[#f8f8f8] hover:bg-[#eeeeee] text-[#333333]'
                }`}
              >
                <Plus className="w-3.5 h-3.5 text-[#417690]" />
                <span>Create Role</span>
              </button>

              {roles.length === 0 ? (
                <div className="text-[12px] text-[#777777] py-1">
                  No roles loaded yet.
                </div>
              ) : (
                <ul className="divide-y divide-[#eeeeee] pt-1">
                  {roles.map((r) => {
                    const isBuiltIn = r.id === 'role_general_citizen' || r.id === 'role_professional_journalist';
                    return (
                      <li key={r.id} className="py-1.5 flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPanelView('users');
                            setChosenAction(`assign_role:${r.id}`);
                          }}
                          className="text-left min-w-0 flex-1 hover:underline cursor-pointer"
                          title="Select this role in Action dropdown"
                        >
                          <div className="font-medium text-[#205067] truncate">{r.name}</div>
                          <div className="text-[11px] text-[#777777]">
                            {r.features.length} features
                            {r.feature_permissions
                              ? ` · ${r.features.filter((fid) => r.feature_permissions?.[fid] === 'view').length} view-only`
                              : ''}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditRoleForm(r)}
                          aria-label={`Edit role ${r.name}`}
                          className="p-1 text-[#777777] hover:text-[#205067] cursor-pointer"
                          title="Edit permissions"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {!isBuiltIn && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteRole(r)}
                            aria-label={`Delete role ${r.name}`}
                            className="p-1 text-[#999999] hover:text-[#ba2121] cursor-pointer"
                            title="Delete role"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Content & Review Container: Unclaimed News Voting & Journalist Evidence */}
          <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
            <div className="bg-[#79aec8] text-white px-3.5 py-2 text-[12px] font-semibold uppercase tracking-wider">
              Content &amp; Verification
            </div>
            <div className="divide-y divide-[#eeeeee]">
              <button
                type="button"
                onClick={() => setPanelView('unclaimed_news')}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left text-[13px] cursor-pointer transition-colors ${
                  panelView === 'unclaimed_news'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#447e9b]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Scale className="w-4 h-4 text-[#417690]" />
                  <span>Unclaimed News Review</span>
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#417690]/10 text-[#205067]">
                  {unclaimedItems.filter((i) => i.status === 'unclaimed').length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPanelView('audit_logs');
                  void fetchAuditLogs();
                }}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left text-[13px] cursor-pointer transition-colors ${
                  panelView === 'audit_logs'
                    ? 'bg-[#edf5f9] font-semibold text-[#205067]'
                    : 'hover:bg-[#f6f6f6] text-[#447e9b]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#417690]" />
                  <span>Audit Log</span>
                </span>
              </button>
            </div>
          </div>
        </aside>

        {/* Main Right Panel: "Create Role", "Unclaimed News Review", "Audit Log", or "Select user to change" Table */}
        <section className="lg:col-span-9 space-y-4 min-w-0">
          {panelView === 'audit_logs' ? (
            <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
              <div className="bg-[#417690] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-[16px] font-medium">System Audit Log</h1>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <input
                      type="text"
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void fetchAuditLogs(auditQuery);
                      }}
                      placeholder="Filter actor, action, role..."
                      className="px-2.5 py-1 pl-7 rounded text-[12px] text-[#111111] bg-white focus:outline-none"
                    />
                    <Search className="w-3.5 h-3.5 text-[#777777] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchAuditLogs(auditQuery)}
                    disabled={loadingAudit}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#205067] hover:bg-[#16394a] text-[12px] text-white cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead className="bg-[#f8f8f8] border-b border-[#e2e2e2] text-[#555555] uppercase text-[11px]">
                    <tr>
                      <th className="py-2 px-3">Time</th>
                      <th className="py-2 px-3">Actor</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Target</th>
                      <th className="py-2 px-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eeeeee]">
                    {loadingAudit && auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-[#777777]">
                          Loading audit events...
                        </td>
                      </tr>
                    ) : auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-[#777777]">
                          No audit events recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-[#f9fbfc]">
                          <td className="py-2 px-3 whitespace-nowrap text-[#555555]">
                            {formatTimestamp(log.timestamp)}
                          </td>
                          <td className="py-2 px-3 font-medium text-[#205067]">{log.actor}</td>
                          <td className="py-2 px-3">
                            <span className="px-2 py-0.5 rounded bg-[#edf5f9] border border-[#79aec8]/50 text-[#205067] text-[11px]">
                              {log.role}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono-code text-[11.5px] text-[#333333]">
                            {log.action}
                          </td>
                          <td className="py-2 px-3 text-[#444444]">{log.target || '—'}</td>
                          <td className="py-2 px-3 text-[#555555]">{log.details || '—'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : panelView === 'unclaimed_news' ? (
            <AdminUnclaimedNewsPanel
              initialItems={unclaimedItems}
              onItemsUpdated={setUnclaimedItems}
              onSessionExpired={() => {
                setAdmin(null);
                setAdminExpiresAt(null);
                setLoginError('Admin session expired. Please log in again.');
              }}
            />
          ) : panelView === 'create_role' ? (
            <div className="bg-white border border-[#e2e2e2] rounded overflow-hidden">
              <div className="bg-[#417690] text-white px-5 py-3 flex items-center justify-between">
                <h1 className="text-[16px] font-medium">
                  {editingRoleId ? `Edit role: ${roleName}` : 'Add role'}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRoleId(null);
                    setPanelView('users');
                  }}
                  className="text-xs text-white/85 hover:text-white underline cursor-pointer"
                >
                  Back to users
                </button>
              </div>

              <form onSubmit={handleSaveRole} className="p-6 space-y-5">
                {roleError && (
                  <div
                    role="alert"
                    className="rounded border border-[#ba2121]/40 bg-[#ffefef] px-3 py-2 text-[13px] text-[#ba2121] flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{roleError}</span>
                  </div>
                )}

                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-[240px] max-w-md">
                    <label htmlFor="role-name" className="block text-[13px] font-semibold text-[#333333]">
                      Role name: *
                    </label>
                    <input
                      id="role-name"
                      type="text"
                      value={roleName}
                      onChange={(e) => setRoleName(e.target.value)}
                      placeholder="e.g. Fact Reviewer, Bureau Editor"
                      className="w-full px-3 py-2 border border-[#cccccc] rounded text-[14px] text-[#111111] bg-white focus:outline-none focus:border-[#417690]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="role-permission-action"
                      className="block text-[13px] font-semibold text-[#333333]"
                    >
                      Permission:
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        id="role-permission-action"
                        value={bulkPermissionAction}
                        onChange={(e) => setBulkPermissionAction(e.target.value)}
                        className="px-2.5 py-2 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690] cursor-pointer min-w-[250px]"
                      >
                        <option value="">---------</option>
                        <option value="view:all">View only — All features</option>
                        <option value="view_edit:all">View and edit only — All features</option>
                        <option value="view:selected">View only — Individual selected features</option>
                        <option value="view_edit:selected">View and edit only — Individual selected features</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleApplyPermissionAction}
                        className="px-3.5 py-2 rounded border border-[#cccccc] bg-[#417690] hover:bg-[#205067] text-white text-[13px] font-medium cursor-pointer"
                      >
                        Go
                      </button>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-semibold text-[#333333]">
                        Website features & permissions: *
                      </div>
                      <p className="text-[12px] text-[#666666]">
                        Check features and set View only or View and edit individually or via Permission above before saving.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      <button
                        type="button"
                        onClick={() => {
                          const allIds = availableFeatures.map((f) => f.id);
                          setSelectedFeatures(allIds);
                          setFeaturePermissions((curr) => {
                            const next = { ...curr };
                            allIds.forEach((fid) => {
                              if (!next[fid]) next[fid] = 'view_edit';
                            });
                            return next;
                          });
                        }}
                        className="text-[#417690] hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                      <span className="text-[#cccccc]">|</span>
                      <button
                        type="button"
                        onClick={() => setSelectedFeatures([])}
                        className="text-[#417690] hover:underline cursor-pointer"
                      >
                        Clear all
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border border-[#e5e5e5] rounded p-3.5 bg-[#fafafa]">
                    {availableFeatures.map((feat) => {
                      const isChecked = selectedFeatures.includes(feat.id);
                      const permMode: FeaturePermissionMode =
                        featurePermissions[feat.id] === 'view' ? 'view' : 'view_edit';
                      return (
                        <div
                          key={feat.id}
                          className={`flex items-start justify-between gap-2.5 p-2.5 rounded border transition-colors ${
                            isChecked
                              ? 'bg-[#edf5f9] border-[#79aec8]'
                              : 'bg-white border-[#e2e2e2] hover:border-[#cccccc]'
                          }`}
                        >
                          <label className="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleFeature(feat.id)}
                              className="mt-0.5 cursor-pointer accent-[#417690]"
                            />
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[#222222]">{feat.label}</div>
                              <div className="text-[11.5px] text-[#666666]">{feat.description}</div>
                            </div>
                          </label>
                          <select
                            aria-label={`${feat.label} permission`}
                            value={permMode}
                            onChange={(e) =>
                              setIndividualFeaturePermission(
                                feat.id,
                                e.target.value as FeaturePermissionMode,
                              )
                            }
                            className={`shrink-0 px-2 py-1 rounded border text-[11.5px] font-medium focus:outline-none focus:border-[#417690] cursor-pointer ${
                              isChecked
                                ? permMode === 'view'
                                  ? 'bg-[#fff8e1] border-[#e0b84c] text-[#6b4f00]'
                                  : 'bg-white border-[#79aec8] text-[#205067]'
                                : 'bg-[#f4f4f4] border-[#dddddd] text-[#888888]'
                            }`}
                          >
                            <option value="view">View only</option>
                            <option value="view_edit">View and edit</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center gap-2.5 px-3 py-2.5 rounded border border-[#e5e5e5] bg-[#fafafa] text-[13px] text-[#333333] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresVerification}
                    onChange={(e) => setRequiresVerification(e.target.checked)}
                    className="accent-[#417690] cursor-pointer"
                  />
                  <span>
                    Require journalist verification details (ID card photo, phone, location, profession, workplace) on manual signup &amp; Google login
                  </span>
                </label>

                <div className="pt-3 border-t border-[#eeeeee] flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setPanelView('users')}
                    className="px-4 py-2 rounded border border-[#cccccc] bg-white hover:bg-[#f2f2f2] text-[13px] text-[#333333] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingRole}
                    className="px-5 py-2 rounded bg-[#417690] hover:bg-[#205067] disabled:opacity-60 text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {savingRole && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{savingRole ? 'Saving role...' : 'Submit role'}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-[20px] font-normal text-[#333333]">
                  Select user to change
                </h1>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#777777] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search name, email, role, ID..."
                      className="pl-8 pr-3 py-1.5 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690] w-56 sm:w-64"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchAdminData()}
                    disabled={loadingUsers}
                    className="px-3 py-1.5 rounded border border-[#cccccc] bg-white hover:bg-[#f2f2f2] text-[12.5px] text-[#333333] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              {feedback && (
                <div
                  role="status"
                  className={`rounded px-3.5 py-2.5 text-[13px] flex items-center gap-2 border ${
                    feedback.kind === 'success'
                      ? 'bg-[#dfd] border-[#b5d6b5] text-[#1d5e1d]'
                      : 'bg-[#ffefef] border-[#ba2121]/40 text-[#ba2121]'
                  }`}
                >
                  {feedback.kind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              {/* Django Admin Bulk Action Bar */}
              <div className="bg-white border border-[#e2e2e2] rounded px-4 py-3 flex flex-wrap items-center gap-3 text-[13px]">
                <label htmlFor="dj-action" className="text-[#333333] font-medium">
                  Action:
                </label>
                <select
                  id="dj-action"
                  value={chosenAction}
                  onChange={(e) => setChosenAction(e.target.value)}
                  className="px-2.5 py-1.5 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690] cursor-pointer min-w-[230px]"
                >
                  <option value="">---------</option>
                  {actions.map((act) => (
                    <option key={act.value} value={act.value}>
                      {act.label}
                    </option>
                  ))}
                </select>

                {chosenAction.startsWith('assign_role:') &&
                  chosenAction !== 'assign_role:role_general_citizen' && (
                    <div className="flex items-center gap-2">
                      <label htmlFor="dj-badge" className="text-[#333333] font-medium whitespace-nowrap">
                        Assign badge of profession:
                      </label>
                      <input
                        id="dj-badge"
                        type="text"
                        list="profession-badge-presets"
                        value={badgeOfProfession}
                        onChange={(e) => setBadgeOfProfession(e.target.value)}
                        placeholder="e.g. Investigative Journalist"
                        className="px-2.5 py-1.5 border border-[#cccccc] rounded bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#417690] w-52"
                      />
                      <datalist id="profession-badge-presets">
                        <option value="Investigative Journalist" />
                        <option value="Senior Correspondent" />
                        <option value="Fact-Checker" />
                        <option value="Bureau Editor" />
                        <option value="Broadcast Reporter" />
                        <option value="OSINT Analyst" />
                      </datalist>
                    </div>
                  )}

                <button
                  type="button"
                  onClick={handleRunAction}
                  disabled={runningAction}
                  className="px-3.5 py-1.5 rounded border border-[#cccccc] bg-[#417690] hover:bg-[#205067] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {runningAction ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>{runningAction ? 'Running...' : 'Go'}</span>
                </button>

                <span className="text-[12px] text-[#666666] ml-auto">
                  {selectedIds.length} of {filteredUsers.length} selected
                </span>
              </div>

              {/* Users Table */}
              <div className="bg-white border border-[#e2e2e2] rounded overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[#f6f6f6] border-b border-[#e2e2e2] text-[12px] font-semibold text-[#555555] uppercase tracking-wider">
                      <th className="py-2.5 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          aria-label="Select all visible users"
                          className="cursor-pointer accent-[#417690]"
                        />
                      </th>
                      <th className="py-2.5 px-3">User & Verification</th>
                      <th className="py-2.5 px-3">Email</th>
                      <th className="py-2.5 px-3">Role & Badge</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Profession / Location</th>
                      <th className="py-2.5 px-3">Phone & Workplace</th>
                      <th className="py-2.5 px-3">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eeeeee]">
                    {filteredUsers.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-[#777777]">
                          {loadingUsers ? 'Loading users from Neo4j...' : 'No matching users found.'}
                        </td>
                      </tr>
                    ) : (
                      filteredUsers.map((u, idx) => {
                        const checked = selectedIds.includes(u.id);
                        const suspended = u.account_status === 'suspended';
                        const isUnverifiedPro = Boolean(u.is_journalist && !u.professional_verified);
                        const featureCount = Array.isArray(u.allowed_features) ? u.allowed_features.length : null;
                        return (
                          <tr
                            key={u.id}
                            className={`${
                              checked
                                ? 'bg-[#ffffcc]'
                                : isUnverifiedPro
                                ? 'bg-[#fff8f8] hover:bg-[#ffefef]'
                                : idx % 2 === 1
                                ? 'bg-[#fafafa] hover:bg-[#f2f7fa]'
                                : 'bg-white hover:bg-[#f2f7fa]'
                            } transition-colors`}
                          >
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRow(u.id)}
                                aria-label={`Select ${u.name}`}
                                className="cursor-pointer accent-[#417690]"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-medium">
                              <div className="flex flex-col items-start gap-1">
                                <button
                                  type="button"
                                  onClick={() => setInspectedUser(u)}
                                  className="text-[#205067] hover:underline font-semibold text-left cursor-pointer"
                                >
                                  {u.name || '(No name)'}
                                </button>
                                {isUnverifiedPro && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ffefef] border border-[#ba2121]/40 text-[#ba2121] text-[11px] font-semibold">
                                    <span className="w-2 h-2 rounded-full bg-[#ba2121]" />
                                    <span>Unverified Professional</span>
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-[#444444] break-all">{u.email || '—'}</td>
                            <td className="py-2.5 px-3">
                              <div className="flex flex-col items-start gap-1">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11.5px] font-medium ${
                                    u.professional_verified
                                      ? 'bg-[#e6f7f1] text-[#0c6b4d] border border-[#0c6b4d]/25'
                                      : u.assigned_role_id
                                      ? 'bg-[#edf5f9] text-[#205067] border border-[#79aec8]/50'
                                      : 'bg-[#f0f0f0] text-[#555555]'
                                  }`}
                                >
                                  {u.role || 'General Citizen'}
                                  {featureCount !== null ? ` (${featureCount})` : ''}
                                </span>
                                {u.assigned_badge && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#edf7ff] border border-[#417690]/35 text-[#205067] text-[11px] font-semibold">
                                    <Award className="w-3 h-3 text-[#417690]" />
                                    <span>{u.assigned_badge}</span>
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              {suspended ? (
                                <span className="px-2 py-0.5 rounded bg-[#ffefef] text-[#ba2121] text-[11.5px] font-medium">
                                  Suspended
                                </span>
                              ) : isUnverifiedPro ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#ffefef] text-[#ba2121] text-[11.5px] font-semibold">
                                  <AlertCircle className="w-3 h-3" />
                                  <span>Pending Review</span>
                                </span>
                              ) : u.professional_verified ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#e7f7e7] text-[#1d5e1d] text-[11.5px] font-medium">
                                  <BadgeCheck className="w-3.5 h-3.5" />
                                  <span>Verified Pro</span>
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-[#e7f7e7] text-[#1d5e1d] text-[11.5px] font-medium">
                                  Active Citizen
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-[12px] text-[#444444]">
                              {u.profession && <div className="font-medium text-[#222222]">{u.profession}</div>}
                              {u.location && <div className="text-[#666666]">{u.location}</div>}
                              {!u.profession && !u.location && '—'}
                            </td>
                            <td className="py-2.5 px-3 text-[12px] text-[#555555]">
                              {u.phone_number && <div className="font-mono">{u.phone_number}</div>}
                              {u.organization && <div className="text-[#333333]">{u.organization}</div>}
                              {u.id_card_photo && (
                                <button
                                  type="button"
                                  onClick={() => setInspectedUser(u)}
                                  className="text-[11px] text-[#417690] hover:underline cursor-pointer mt-0.5"
                                >
                                  View ID Card
                                </button>
                              )}
                              {!u.phone_number && !u.organization && !u.id_card_photo && '—'}
                            </td>
                            <td className="py-2.5 px-3 text-[12px] text-[#666666] whitespace-nowrap">
                              {formatTimestamp(u.created_at)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="text-[12px] text-[#666666]">
                {filteredUsers.length} user(s) shown · Click any user name to inspect full details and permissions.
              </div>
            </>
          )}
        </section>
      </div>

      {/* Selected User Full Details Modal */}
      {inspectedUser && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white border border-[#cccccc] rounded shadow-xl max-w-lg w-full overflow-hidden text-[#333333]">
            <div className="bg-[#417690] text-white px-5 py-3 flex items-center justify-between">
              <span className="text-[15px] font-medium">User record: {inspectedUser.name}</span>
              <button
                type="button"
                onClick={() => setInspectedUser(null)}
                aria-label="Close details"
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-[13px] max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Account ID</div>
                  <div className="font-mono text-[12px]">{inspectedUser.id}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Status</div>
                  <div className="capitalize font-medium">{inspectedUser.account_status || 'active'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Email</div>
                  <div className="break-all">{inspectedUser.email}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Role</div>
                  <div>{inspectedUser.role || 'General Citizen'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Assigned Badge</div>
                  <div className="font-semibold text-[#205067]">{inspectedUser.assigned_badge || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Profession</div>
                  <div>{inspectedUser.profession || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Workplace / Organization</div>
                  <div>{inspectedUser.organization || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Location</div>
                  <div>{inspectedUser.location || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Phone</div>
                  <div>{inspectedUser.phone_number || '—'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Joined</div>
                  <div>{formatTimestamp(inspectedUser.created_at)}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Last Login</div>
                  <div>{formatTimestamp(inspectedUser.last_login_at)}</div>
                </div>
              </div>

              {Array.isArray(inspectedUser.allowed_features) && (
                <div>
                  <div className="text-[11px] uppercase text-[#777777] mb-1">Granted Role Features</div>
                  <div className="flex flex-wrap gap-1.5">
                    {inspectedUser.allowed_features.map((f) => {
                      const mode = inspectedUser.feature_permissions?.[f] === 'view' ? 'View only' : 'View & edit';
                      return (
                        <span
                          key={f}
                          className="px-2 py-0.5 rounded bg-[#edf5f9] border border-[#79aec8]/50 text-[#205067] text-[11.5px]"
                        >
                          {availableFeatures.find((af) => af.id === f)?.label || f} · {mode}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {inspectedUser.bio && (
                <div>
                  <div className="text-[11px] uppercase text-[#777777]">Bio</div>
                  <div className="mt-0.5 text-[#444444]">{inspectedUser.bio}</div>
                </div>
              )}

              {inspectedUser.id_card_photo && (
                <div>
                  <div className="text-[11px] uppercase text-[#777777] mb-1">Uploaded ID Card Photo</div>
                  <img
                    src={inspectedUser.id_card_photo}
                    alt="Journalist ID card"
                    className="max-h-44 rounded border border-[#dddddd] object-contain"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
