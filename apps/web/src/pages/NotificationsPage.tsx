import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bell, Check, CheckCheck, Clock, Lock } from 'lucide-react';
import type { NotificationType } from '@findora/shared';
import { AppShell } from '../components/layout/AppShell';
import {
  EmptyInvestigationState,
  ErrorNotice,
  PanelSkeleton,
} from '../components/ui/StateViews';
import { useAuth } from '../context/AuthContext';
import {
  ApiClientError,
  fetchNotifications,
  markAllNotificationsReadApi,
  markNotificationReadApi,
} from '../lib/apiClient';

const TYPE_LABELS: Record<'all' | NotificationType, string> = {
  all: 'All Alerts',
  potential_match: 'Potential Match',
  verification_required: 'Verification Needed',
  verification_completed: 'Verified',
  verification_rejected: 'Rejected',
  verification_expired: 'Expired',
  handover_scheduled: 'Handover',
  handover_cancelled: 'Cancelled',
  recovery_confirmed: 'Recovered',
  dispute_filed: 'Dispute',
  report_updated: 'Report Update',
};

export function NotificationsPage() {
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [typeFilter, setTypeFilter] = useState<'all' | NotificationType>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const notifQuery = useQuery({
    queryKey: ['notifications', user?.id, typeFilter, unreadOnly],
    queryFn: () => fetchNotifications({ unreadOnly, type: typeFilter }),
    enabled: Boolean(user),
    retry: 1,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationReadApi(id),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to mark notification read.');
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => markAllNotificationsReadApi(),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to mark notifications read.');
    },
  });

  const visible = notifQuery.data?.notifications ?? [];
  const unreadCount = notifQuery.data?.unreadCount ?? 0;

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-cyan-300">
              Notification Feed · Event-Driven Persistence
            </span>
            <h1 className="font-display mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
              Notifications ({unreadCount} Unread)
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Persisted per-user alerts generated from AI matches, ownership verification decisions, and recovery milestones.
            </p>
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => markAllMutation.mutate()}
              disabled={unreadCount === 0 || markAllMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3.5 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {markAllMutation.isPending ? 'Updating...' : 'Mark All Read'}
            </button>
          ) : null}
        </div>

        {actionError ? (
          <div className="mb-4">
            <ErrorNotice title="Notification Action Failed" message={actionError} />
          </div>
        ) : null}

        {!authLoading && !user ? (
          <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
              <Lock className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display mt-4 text-lg font-semibold text-slate-100">
              Sign In to View Your Notifications
            </h2>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              Notifications are strictly scoped to the authenticated account so another user&apos;s match alerts or verification outcomes are never exposed.
            </p>
            <Link
              to="/auth"
              className="mt-5 inline-block rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300"
            >
              Sign In at /auth
            </Link>
          </section>
        ) : authLoading || notifQuery.isLoading ? (
          <PanelSkeleton rows={4} />
        ) : notifQuery.isError ? (
          <ErrorNotice
            title="Unable to load notifications"
            message={
              notifQuery.error instanceof ApiClientError
                ? notifQuery.error.message
                : 'Could not reach the notifications endpoint.'
            }
            onRetry={() => void notifQuery.refetch()}
          />
        ) : (
          <>
            {/* Filters */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/90 bg-[#0D1322] p-3.5">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(TYPE_LABELS) as Array<'all' | NotificationType>).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTypeFilter(key)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      typeFilter === key
                        ? 'border border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                        : 'border border-slate-800 bg-[#090E1A] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {TYPE_LABELS[key]}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-[#090E1A] accent-cyan-400"
                />
                Unread only
              </label>
            </div>

            {visible.length === 0 ? (
              <EmptyInvestigationState
                title="No notifications match this filter"
                description="No persisted alerts exist for the active filter. Switch to All Alerts or submit a report to receive real event notifications."
                actionLabel={typeFilter !== 'all' || unreadOnly ? 'Show All Alerts' : undefined}
                onAction={
                  typeFilter !== 'all' || unreadOnly
                    ? () => {
                        setTypeFilter('all');
                        setUnreadOnly(false);
                      }
                    : undefined
                }
              />
            ) : (
              <div className="space-y-3">
                {visible.map((item) => (
                  <div
                    key={item.id}
                    className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border p-4 transition ${
                      item.isRead
                        ? 'border-slate-800/80 bg-[#0D1322]'
                        : 'border-cyan-400/35 bg-[#131B2E]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Bell
                          className={`h-3.5 w-3.5 ${item.isRead ? 'text-slate-500' : 'text-cyan-300'}`}
                          aria-hidden="true"
                        />
                        <span className="font-mono-tabular rounded border border-slate-700/80 bg-[#090E1A] px-2 py-0.5 text-[10px] uppercase text-slate-300">
                          {TYPE_LABELS[item.type] ?? item.type}
                        </span>
                        {item.isDemo ? (
                          <span className="font-mono-tabular rounded border border-amber-400/25 px-1.5 py-0.5 text-[9px] uppercase text-amber-300">
                            DEMO
                          </span>
                        ) : null}
                        {!item.isRead ? (
                          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono-tabular text-[10px] text-cyan-200">
                            UNREAD
                          </span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-slate-400">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {item.createdAt}
                        </span>
                      </div>
                      <h2 className="font-display mt-2 text-sm font-semibold text-slate-100">
                        {item.title}
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">{item.body}</p>

                      {item.relatedReportId || item.relatedInvestigationId ? (
                        <div className="mt-2 flex flex-wrap gap-2 font-mono-tabular text-[10px] text-slate-400">
                          {item.relatedReportId ? (
                            <span className="rounded border border-slate-800 bg-[#090E1A] px-2 py-0.5">
                              Report: {item.relatedReportId}
                            </span>
                          ) : null}
                          {item.relatedInvestigationId ? (
                            <span className="rounded border border-slate-800 bg-[#090E1A] px-2 py-0.5">
                              Investigation: {item.relatedInvestigationId}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      {!item.isRead ? (
                        <button
                          type="button"
                          disabled={markReadMutation.isPending}
                          onClick={() => markReadMutation.mutate(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#090E1A] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-cyan-400/40 disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          Mark Read
                        </button>
                      ) : null}
                      <Link
                        to={item.linkPath}
                        onClick={() => {
                          if (!item.isRead) {
                            markReadMutation.mutate(item.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 py-1.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/20"
                      >
                        Open
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
