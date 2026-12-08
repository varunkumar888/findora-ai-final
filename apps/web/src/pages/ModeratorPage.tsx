import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AuditLogEntry, ModerationCase } from '@findora/shared';
import { AppShell } from '../components/layout/AppShell';
import { INPUT_CLASSES } from '../components/forms/FormField';
import { ErrorNotice, PanelSkeleton } from '../components/ui/StateViews';
import { useAuth } from '../context/AuthContext';
import {
  ApiClientError,
  apiRequest,
  fetchPilotMetrics,
  fetchVerifications,
} from '../lib/apiClient';

export function ModeratorPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [notesByCase, setNotesByCase] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const isModerator = user?.role === 'moderator';

  const casesQuery = useQuery({
    queryKey: ['moderation-cases'],
    queryFn: () => apiRequest<{ cases: ModerationCase[] }>('/api/moderation/cases'),
    enabled: isModerator,
    retry: false,
  });

  const auditQuery = useQuery({
    queryKey: ['moderation-audit-logs'],
    queryFn: () => apiRequest<{ auditLogs: AuditLogEntry[] }>('/api/moderation/audit-logs'),
    enabled: isModerator,
    retry: false,
  });

  const pilotMetricsQuery = useQuery({
    queryKey: ['moderation-pilot-metrics'],
    queryFn: () => fetchPilotMetrics(),
    enabled: isModerator,
    retry: false,
  });

  const verificationQuery = useQuery({
    queryKey: ['verifications', user?.id],
    queryFn: () => fetchVerifications(),
    enabled: isModerator,
    retry: false,
  });

  const updateCaseMutation = useMutation({
    mutationFn: ({
      caseId,
      status,
      resolutionNotes,
    }: {
      caseId: string;
      status: ModerationCase['status'];
      resolutionNotes: string;
    }) =>
      apiRequest<{ ok: boolean }>(`/api/moderation/cases/${caseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNotes }),
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['moderation-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['moderation-audit-logs'] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Failed to update moderation case.',
      );
    },
  });

  const cases = casesQuery.data?.cases ?? [];
  const auditLogs = auditQuery.data?.auditLogs ?? [];
  const pendingReviews = (verificationQuery.data?.sessions ?? []).filter(
    (session) => session.status === 'pending_review',
  );

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-violet-300">
            Campus Governance &amp; Safety · Server-Enforced RBAC
          </span>
          <h1 className="font-display mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
            Campus Moderator Console
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Protected by server-side moderator role verification and backed by append-only SQLite audit logs.
          </p>
        </div>

        <span className="font-mono-tabular rounded-md border border-slate-800 bg-[#0D1322] px-2.5 py-1.5 text-xs text-slate-300">
          Server Role: {user?.role ?? 'unauthenticated'}
        </span>
      </div>

      {!isModerator ? (
        <section
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-[#0D1322] p-8 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/12 text-rose-300">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-slate-100">
            Moderator Authorization Required
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-slate-400">
            Only accounts authenticated with server-side <code className="text-violet-300">moderator</code> role can access flagged cases or audit logs. Frontend role spoofing is disabled.
          </p>
          <Link
            to="/auth"
            className="mt-5 inline-block rounded-lg bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-400"
          >
            Sign In as Moderator at /auth
          </Link>
        </section>
      ) : casesQuery.isLoading || auditQuery.isLoading || verificationQuery.isLoading ? (
        <PanelSkeleton rows={4} />
      ) : casesQuery.isError || auditQuery.isError || verificationQuery.isError ? (
        <ErrorNotice
          title="Unable to load moderation queue"
          message="Ensure the API server is running and your moderator session is valid."
          onRetry={() => {
            void casesQuery.refetch();
            void auditQuery.refetch();
            void verificationQuery.refetch();
          }}
        />
      ) : (
        <div className="space-y-6">
          {actionError ? <ErrorNotice title="Moderation Action Failed" message={actionError} /> : null}

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              {
                label: 'Open / Investigating Cases',
                value: cases.filter((c) => c.status === 'open' || c.status === 'investigating').length,
              },
              {
                label: 'Resolved / Dismissed',
                value: cases.filter((c) => c.status === 'resolved' || c.status === 'dismissed').length,
              },
              { label: 'Audit Entries Loaded', value: auditLogs.length },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-800 bg-[#0D1322] p-4"
              >
                <p className="font-mono-tabular text-xl font-bold text-slate-100">{stat.value}</p>
                <p className="mt-1 text-xs text-slate-400">{stat.label}</p>
              </div>
            ))}
          </div>

          <section className="rounded-xl border border-violet-400/25 bg-violet-500/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-violet-200">
                  Ownership Verification Reviews
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Matching evidence is not authorization. Approve only after independently reviewing the claim.
                </p>
              </div>
              <Link
                to="/verification"
                className="rounded-lg border border-violet-400/30 px-3 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-500/10"
              >
                Open Verification Queue
              </Link>
            </div>
            {pendingReviews.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {pendingReviews.map((session) => (
                  <li key={session.id}>
                    <Link
                      to={`/verification?session=${encodeURIComponent(session.id)}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#090E1A] px-3 py-2 text-xs hover:border-violet-400/35"
                    >
                      <span className="font-mono-tabular text-violet-200">{session.id}</span>
                      <span className="text-slate-300">{session.itemTitle}</span>
                      <span className="text-amber-200">Pending decision</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-slate-500">No ownership reviews are pending.</p>
            )}
          </section>

          {pilotMetricsQuery.data ? (
            <section
              aria-label="Live Pilot Telemetry (Non-PII)"
              className="rounded-xl border border-cyan-400/25 bg-[#0D1322] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <h2 className="font-display text-xs font-semibold tracking-wider uppercase text-cyan-300">
                  Live Pilot Metrics (Non-PII Aggregate Counts · is_demo = 0 Only)
                </h2>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  Failed Runs: {pilotMetricsQuery.data.failedInvestigations}
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                {[
                  { label: 'Users', val: pilotMetricsQuery.data.registeredUsers },
                  { label: 'Lost / Found', val: `${pilotMetricsQuery.data.lostReports} / ${pilotMetricsQuery.data.foundReports}` },
                  { label: 'Matches', val: pilotMetricsQuery.data.potentialMatches },
                  { label: 'Verified Claims', val: pilotMetricsQuery.data.verifiedClaims },
                  { label: 'Completed / Cancelled', val: `${pilotMetricsQuery.data.completedRecoveries} / ${pilotMetricsQuery.data.cancelledRecoveries}` },
                ].map((m) => (
                  <div key={m.label} className="rounded-lg border border-slate-800 bg-[#090E1A] px-3 py-2">
                    <span className="font-mono-tabular block text-sm font-bold text-slate-100">
                      {m.val}
                    </span>
                    <span className="text-[11px] text-slate-400">{m.label}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-12">
            <section className="min-w-0 space-y-4 lg:col-span-7">
              <h2 className="font-display text-sm font-semibold tracking-wider uppercase text-slate-300">
                Flagged Reports, Lockouts &amp; Disputes ({cases.length})
              </h2>

              {cases.map((mc) => (
                <div
                  key={mc.id}
                  className="rounded-xl border border-slate-800/90 bg-[#0D1322] p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldAlert
                        className={`h-4 w-4 ${
                          mc.severity === 'high' ? 'text-rose-400' : 'text-amber-300'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-mono-tabular text-xs font-semibold text-cyan-300">
                        {mc.id} · {mc.targetType} ({mc.targetId})
                      </span>
                    </div>
                    <span className="font-mono-tabular rounded border border-slate-700 bg-[#090E1A] px-2 py-0.5 text-[10px] uppercase text-slate-200">
                      {mc.status}
                    </span>
                  </div>

                  <h3 className="font-display mt-2 text-sm font-semibold text-slate-100">
                    {mc.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">{mc.reason}</p>

                  {mc.resolutionNotes ? (
                    <p className="mt-2 rounded-lg border border-emerald-400/20 bg-emerald-500/8 px-3 py-2 text-xs text-emerald-200">
                      Resolution: {mc.resolutionNotes}
                    </p>
                  ) : null}

                  <div className="mt-4 space-y-2 border-t border-slate-800 pt-3">
                    <input
                      type="text"
                      value={notesByCase[mc.id] ?? ''}
                      onChange={(e) =>
                        setNotesByCase((prev) => ({ ...prev, [mc.id]: e.target.value }))
                      }
                      placeholder="Add moderator audit note..."
                      aria-label={`Moderator note for ${mc.id}`}
                      className={INPUT_CLASSES}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={updateCaseMutation.isPending}
                        onClick={() =>
                          updateCaseMutation.mutate({
                            caseId: mc.id,
                            status: 'investigating',
                            resolutionNotes:
                              notesByCase[mc.id]?.trim() || 'Escalated for manual desk check.',
                          })
                        }
                        className="rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 py-1.5 text-xs font-medium text-cyan-200 disabled:opacity-50"
                      >
                        Mark Investigating
                      </button>
                      <button
                        type="button"
                        disabled={updateCaseMutation.isPending}
                        onClick={() =>
                          updateCaseMutation.mutate({
                            caseId: mc.id,
                            status: 'resolved',
                            resolutionNotes:
                              notesByCase[mc.id]?.trim() || 'Verified custody & resolved.',
                          })
                        }
                        className="rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-200 disabled:opacity-50"
                      >
                        Resolve Case
                      </button>
                      <button
                        type="button"
                        disabled={updateCaseMutation.isPending}
                        onClick={() =>
                          updateCaseMutation.mutate({
                            caseId: mc.id,
                            status: 'dismissed',
                            resolutionNotes:
                              notesByCase[mc.id]?.trim() || 'No policy violation found.',
                          })
                        }
                        className="rounded-lg border border-slate-700 bg-[#090E1A] px-3 py-1.5 text-xs font-medium text-slate-300 disabled:opacity-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </section>

            <section className="min-w-0 space-y-4 lg:col-span-5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <h2 className="font-display text-sm font-semibold tracking-wider uppercase text-slate-300">
                  Database Audit Logs ({auditLogs.length})
                </h2>
              </div>

              <div className="space-y-2.5 rounded-2xl border border-slate-800/90 bg-[#0D1322] p-4">
                {auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg border border-slate-800 bg-[#090E1A] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular font-semibold text-violet-300">
                        {log.action}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-500">
                        {log.resourceId}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-slate-300">{log.detail}</p>
                    <p className="mt-1 font-mono-tabular text-[10px] text-slate-500">
                      Actor: {log.actorName} ({log.actorRole})
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </AppShell>
  );
}
