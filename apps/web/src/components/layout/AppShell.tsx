import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Cpu,
  FilePlus2,
  GitCompare,
  LayoutDashboard,
  Menu,
  PackageCheck,
  SearchCheck,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { DemoModeBanner, PrivacyShieldBadge } from '../ui/StateViews';
import { useAuth } from '../../context/AuthContext';
import { fetchNotifications } from '../../lib/apiClient';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: string;
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { user, error: authError, refreshSession } = useAuth();

  const notifBadgeQuery = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: () => fetchNotifications(),
    enabled: Boolean(user),
    retry: false,
  });
  const unreadCount = user ? (notifBadgeQuery.data?.unreadCount ?? 0) : 0;

  const primaryNav: NavItem[] = [
    { to: '/dashboard', label: 'Investigation Hub', icon: LayoutDashboard },
    { to: '/matches', label: 'Match Discovery', icon: GitCompare },
    { to: '/workspace', label: 'AI Detective Console', icon: Cpu },
  ];

  const workflowNav: NavItem[] = [
    { to: '/report/lost', label: 'Report Lost Item', icon: SearchCheck },
    { to: '/report/found', label: 'Report Found Item', icon: FilePlus2 },
    { to: '/verification', label: 'Verification Center', icon: ShieldCheck },
    {
      to: '/notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadCount > 0 ? String(unreadCount) : undefined,
    },
    { to: '/recovery', label: 'Recovery Handover', icon: PackageCheck },
    { to: '/moderator', label: 'Moderator Audit', icon: ShieldAlert },
    { to: '/auth', label: 'Account & Session', icon: UserCheck },
  ];

  const renderLinks = (items: NavItem[], onClick?: () => void) =>
    items.map((item) => {
      const Icon = item.icon;
      return (
        <NavLink
          key={item.to}
          to={item.to}
          onClick={onClick}
          className={({ isActive }) =>
            `group flex items-center justify-between rounded-lg px-3 py-2 text-[13px] font-medium transition ${
              isActive
                ? 'border border-cyan-400/30 bg-cyan-500/12 text-cyan-200'
                : 'border border-transparent text-slate-400 hover:bg-[#131B2E] hover:text-slate-100'
            }`
          }
        >
          <span className="flex items-center gap-2.5">
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{item.label}</span>
          </span>
          {item.badge ? (
            <span className="font-mono-tabular rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300">
              {item.badge}
            </span>
          ) : null}
        </NavLink>
      );
    });

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100">
      <a
        href="#main-workspace"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-cyan-400 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-slate-950"
      >
        Skip to investigation content
      </a>

      <div className="flex min-h-screen">
        {/* Desktop Sidebar Rail */}
        <aside
          aria-label="Investigation Navigation"
          className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#090E1A] lg:flex"
        >
          <div className="flex h-14 items-center justify-between border-b border-slate-800/80 px-4">
            <Link to="/" className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/12 text-cyan-300">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <span className="font-display block text-sm font-bold tracking-tight text-slate-100">
                  Findora AI
                </span>
                <span className="font-mono-tabular block text-[10px] text-slate-400">
                  CAMPUS DETECTIVE
                </span>
              </div>
            </Link>
          </div>

          <nav aria-label="Primary Sidebar Navigation" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
            <div>
              <p className="mb-2 px-3 font-mono-tabular text-[10px] font-semibold tracking-wider uppercase text-slate-500">
                Core Investigation
              </p>
              <div className="space-y-1">{renderLinks(primaryNav)}</div>
            </div>

            <div>
              <p className="mb-2 px-3 font-mono-tabular text-[10px] font-semibold tracking-wider uppercase text-slate-500">
                Intake, Verification &amp; Ops
              </p>
              <div className="space-y-1">{renderLinks(workflowNav)}</div>
            </div>
          </nav>

          <div className="border-t border-slate-800/80 p-3">
            <div className="rounded-lg border border-slate-800 bg-[#0D1322] p-3">
              <PrivacyShieldBadge label="Zero-Leak Verification" />
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                {user
                  ? `Signed in: ${user.fullName} (${user.role})`
                  : 'Unauthenticated guest — sign in for persistent actions'}
              </p>
            </div>

          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/70"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-slate-800 bg-[#090E1A]">
              <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
                <Link
                  to="/"
                  onClick={() => setMobileOpen(false)}
                  className="font-display text-sm font-bold text-slate-100"
                >
                  Findora AI
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 text-slate-300"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav aria-label="Mobile Navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
                <div className="space-y-1">{renderLinks(primaryNav, () => setMobileOpen(false))}</div>
                <div className="space-y-1">
                  <p className="px-3 font-mono-tabular text-[10px] uppercase text-slate-500">
                    Intake &amp; Recovery
                  </p>
                  {renderLinks(workflowNav, () => setMobileOpen(false))}
                </div>
              </nav>
            </aside>
          </div>
        ) : null}

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#070B14]/90 px-4 backdrop-blur-md sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0D1322] text-slate-300 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-mono-tabular rounded border border-slate-800 bg-[#0D1322] px-2 py-0.5 text-[11px] text-cyan-300">
                  {location.pathname}
                </span>
                <span className="hidden sm:inline text-slate-500">·</span>
                <span className="hidden sm:inline text-slate-300">
                  Campus Investigation Workbench
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                to="/auth"
                className="hidden rounded-lg border border-slate-800 bg-[#0D1322] px-2.5 py-1.5 font-mono-tabular text-[11px] text-slate-300 transition hover:border-slate-700 sm:inline-flex"
              >
                {user ? `${user.role.toUpperCase()}` : 'SIGN IN'}
              </Link>
              <Link
                to="/report/lost"
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20"
              >
                <SearchCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Report Lost</span>
              </Link>
              <Link
                to="/"
                className="rounded-lg border border-slate-800 bg-[#0D1322] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100"
              >
                Overview
              </Link>
            </div>
          </header>

          <main id="main-workspace" className="mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
            {!user ? (
              <div className="mb-5">
                <DemoModeBanner context="Viewing public seeded DEMO fixtures · Sign in at /auth to create and manage isolated live reports" />
              </div>
            ) : null}
            {children}
          </main>
        </div>
      </div>
      {authError ? (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-xl border border-rose-400/35 bg-[#160F1B] px-4 py-3 text-xs text-rose-100 shadow-xl sm:inset-x-auto sm:right-5"
        >
          <span>Session status unavailable: {authError}</span>
          <button
            type="button"
            onClick={() => void refreshSession()}
            className="shrink-0 rounded-md border border-rose-300/30 px-2.5 py-1.5 font-semibold hover:bg-rose-500/10"
          >
            Retry
          </button>
        </div>
      ) : null}
    </div>
  );
}
