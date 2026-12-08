import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { verificationReviewSchema, type VerificationReviewInput } from '@findora/shared';
import { AppShell } from '../components/layout/AppShell';
import { FormField, INPUT_CLASSES } from '../components/forms/FormField';
import {
  EmptyInvestigationState,
  ErrorNotice,
  PanelSkeleton,
  PrivacyShieldBadge,
} from '../components/ui/StateViews';
import { useAuth } from '../context/AuthContext';
import {
  ApiClientError,
  fetchVerifications,
  reviewVerificationSession,
  submitVerificationAttemptApi,
} from '../lib/apiClient';

export function VerificationCenterPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialSessionParam = searchParams.get('session');
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(initialSessionParam);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submissionNote, setSubmissionNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [lastFeedback, setLastFeedback] = useState<{
    passed: boolean;
    notes: string;
  } | null>(null);

  const verQuery = useQuery({
    queryKey: ['verifications', user?.id],
    queryFn: () => fetchVerifications(),
    enabled: Boolean(user),
    retry: 1,
  });

  const sessions = verQuery.data?.sessions ?? [];
  const session =
    sessions.find((s) => s.id === (selectedId ?? initialSessionParam)) ?? sessions[0] ?? null;

  const attemptMutation = useMutation({
    mutationFn: (payload: {
      sessionId: string;
      answers: Record<string, string>;
      submissionNote?: string;
    }) => submitVerificationAttemptApi(payload.sessionId, payload.answers, payload.submissionNote),
    onSuccess: (res) => {
      setFormError(null);
      setLastFeedback({ passed: res.passed, notes: res.notes });
      void queryClient.invalidateQueries({ queryKey: ['verifications'] });
      void queryClient.invalidateQueries({ queryKey: ['handovers'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError ? err.message : 'Unable to submit verification attempt.',
      );
    },
  });

  const reviewForm = useForm<VerificationReviewInput>({
    resolver: zodResolver(verificationReviewSchema),
    defaultValues: { decision: 'approve', notes: '' },
  });

  useEffect(() => {
    if (session?.status === 'escalated') {
      reviewForm.setValue('decision', 'reject');
    }
  }, [reviewForm, session?.id, session?.status]);

  const reviewMutation = useMutation({
    mutationFn: (input: { sessionId: string; data: VerificationReviewInput }) =>
      reviewVerificationSession(input.sessionId, input.data),
    onSuccess: () => {
      setFormError(null);
      reviewForm.reset({ decision: 'approve', notes: '' });
      void queryClient.invalidateQueries({ queryKey: ['verifications'] });
      void queryClient.invalidateQueries({ queryKey: ['handovers'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['moderation-cases'] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError ? err.message : 'Unable to record moderator review.',
      );
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setFormError(null);

    if (session.questions.length === 0) {
      if (submissionNote.trim().length < 5) {
        setFormError('Enter descriptive ownership proof details (min 5 characters).');
        return;
      }
      attemptMutation.mutate({
        sessionId: session.id,
        answers: { statement: submissionNote.trim() },
        submissionNote: submissionNote.trim(),
      });
      return;
    }

    for (const q of session.questions) {
      if (!(answers[q.id] ?? '').trim()) {
        setFormError('Please answer every verification prompt before submitting.');
        return;
      }
    }

    attemptMutation.mutate({
      sessionId: session.id,
      answers,
      submissionNote: submissionNote.trim() || undefined,
    });
  };

  return (
    <AppShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-emerald-300">
            Zero-Leakage Ownership Challenge · Persisted SQLite
          </span>
          <h1 className="font-display mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
            Verification Center
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Blind prompts verify ownership server-side via HMAC clues and authorized moderator review. AI match scores never auto-verify claims.
          </p>
        </div>

        <PrivacyShieldBadge label="3-Attempt Anti-Bruteforce Active" />
      </div>

      {!authLoading && !user ? (
        <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display mt-4 text-lg font-semibold text-slate-100">
            Sign In to Access Ownership Verification
          </h2>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
            Verification challenges are restricted to authenticated report owners, claimants, and campus moderators.
          </p>
          <Link
            to="/auth"
            className="mt-5 inline-block rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300"
          >
            Sign In at /auth
          </Link>
        </section>
      ) : authLoading || verQuery.isLoading ? (
        <PanelSkeleton rows={5} />
      ) : verQuery.isError ? (
        <ErrorNotice
          title="Could not load verification sessions"
          message={
            verQuery.error instanceof ApiClientError
              ? verQuery.error.message
              : 'Ensure the Findora API server is running.'
          }
          onRetry={() => void verQuery.refetch()}
        />
      ) : !session ? (
        <EmptyInvestigationState
          title="No verification sessions yet"
          description="Open Candidate Match Discovery and initiate ownership verification on a compatible match."
          actionLabel="Explore Candidate Matches"
          onAction={() => navigate('/matches')}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Session Selector (4 cols) */}
          <div className="min-w-0 space-y-3 lg:col-span-4">
            {sessions.map((vs) => {
              const active = vs.id === session.id;
              const statusColor =
                vs.status === 'verified'
                  ? 'border-emerald-400/30 bg-emerald-500/12 text-emerald-300'
                  : vs.status === 'pending_review'
                    ? 'border-violet-400/30 bg-violet-500/12 text-violet-200'
                    : vs.status === 'escalated' || vs.status === 'rejected' || vs.status === 'expired'
                    ? 'border-rose-400/30 bg-rose-500/12 text-rose-300'
                    : 'border-amber-400/30 bg-amber-500/12 text-amber-300';
              return (
                <button
                  key={vs.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(vs.id);
                    setAnswers({});
                    setSubmissionNote('');
                    setFormError(null);
                    setLastFeedback(null);
                  }}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    active
                      ? 'border-cyan-400/45 bg-[#131B2E]'
                      : 'border-slate-800/90 bg-[#0D1322] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] text-cyan-300">{vs.id}</span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium uppercase ${statusColor}`}
                    >
                      {vs.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <h2 className="font-display mt-1.5 text-sm font-semibold text-slate-100">
                    {vs.itemTitle}
                  </h2>
                  <p className="font-mono-tabular mt-2 text-[11px] text-slate-400">
                    Attempts: {vs.attemptCount} / {vs.maxAttempts} · {vs.lostReportId} ↔{' '}
                    {vs.foundReportId}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Challenge & Review Panel (8 cols) */}
          <div className="min-w-0 space-y-6 lg:col-span-8">
            <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div>
                  <span className="font-mono-tabular text-xs text-cyan-300">
                    SESSION {session.id} · {session.lostReportId} ↔ {session.foundReportId}
                  </span>
                  <h2 className="font-display mt-1 text-lg font-semibold text-slate-100">
                    {session.itemTitle}
                  </h2>
                </div>
                <span className="font-mono-tabular rounded-lg border border-slate-800 bg-[#090E1A] px-3 py-1.5 text-xs text-slate-200">
                  Attempts Used: {session.attemptCount} / {session.maxAttempts}
                </span>
              </div>

              {session.status === 'verified' ? (
                <div className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-5">
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <div>
                      <h3 className="font-display text-base font-semibold text-emerald-200">
                        Ownership Verified
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        {session.reviewNotes
                          ? `Approved by moderator (${session.reviewedByName ?? 'Moderator'}): ${session.reviewNotes}`
                          : 'Verification clues confirmed server-side. Recovery handover coordination is now unlocked.'}
                      </p>
                      <Link
                        to={`/recovery?session=${encodeURIComponent(session.id)}`}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
                      >
                        Proceed to Recovery Handover
                      </Link>
                    </div>
                  </div>
                </div>
              ) : session.status === 'pending_review' ? (
                <div className="mt-5 rounded-xl border border-violet-400/30 bg-violet-500/10 p-5">
                  <div className="flex items-start gap-3">
                    <UserCheck
                      className="mt-0.5 h-5 w-5 shrink-0 text-violet-300"
                      aria-hidden="true"
                    />
                    <div>
                      <h3 className="font-display text-base font-semibold text-violet-200">
                        Evidence Matched — Moderator Approval Required
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        Evidence matching is not permission to take possession. A campus moderator must approve the claim before recovery or contact sharing is unlocked.
                      </p>
                    </div>
                  </div>
                </div>
              ) : session.status === 'rejected' ? (
                <div
                  role="alert"
                  className="mt-5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-5"
                >
                  <div className="flex items-start gap-3">
                    <XCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-rose-400"
                      aria-hidden="true"
                    />
                    <div>
                      <h3 className="font-display text-base font-semibold text-rose-200">
                        Verification Rejected by Campus Moderator
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-rose-100/85">
                        {session.reviewNotes ?? 'Moderator determined submitted proof did not match custody evidence.'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : session.status === 'expired' ? (
                <div role="alert" className="mt-5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-5">
                  <h3 className="font-display text-base font-semibold text-rose-200">
                    Verification Expired
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-rose-100/85">
                    The seven-day review period ended. This claim cannot be approved; start a new verification request if appropriate.
                  </p>
                </div>
              ) : session.status === 'escalated' || session.attemptCount >= session.maxAttempts ? (
                <div
                  role="alert"
                  className="mt-5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-5"
                >
                  <div className="flex items-start gap-3">
                    <ShieldAlert
                      className="mt-0.5 h-5 w-5 shrink-0 text-rose-400"
                      aria-hidden="true"
                    />
                    <div>
                      <h3 className="font-display text-base font-semibold text-rose-200">
                        Session Locked &amp; Escalated to Campus Moderator
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-rose-100/85">
                        {session.escalationReason ??
                          'Maximum verification attempts exhausted. Moderator review is required before proceeding.'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : user?.id !== session.claimantId ? (
                <div className="mt-5 rounded-xl border border-slate-800 bg-[#090E1A] p-4 text-xs text-slate-300">
                  <div className="flex items-center gap-2 font-medium text-cyan-300">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Private Verification Isolation Active
                  </div>
                  <p className="mt-1.5 text-slate-400">
                    Only the session claimant can submit private ownership responses. Private clues and claimant answers are hidden from other accounts.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
                  <div className="rounded-xl border border-slate-800 bg-[#090E1A] p-3.5 text-xs text-slate-300">
                    <div className="flex items-center gap-2 font-medium text-cyan-300">
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      Zero-Leakage Guarantee
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Answers are evaluated server-side using HMAC-SHA256 clue digests without exposing secret values. Wrong submissions count toward the 3-attempt lockout limit.
                    </p>
                  </div>

                  {session.questions.map((q, index) => (
                    <div key={q.id} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label htmlFor={q.id} className="text-xs font-medium text-slate-100">
                          Prompt {index + 1}: {q.prompt}
                        </label>
                        <span className="font-mono-tabular text-[10px] text-slate-500">
                          {q.hintCategory}
                        </span>
                      </div>
                      <input
                        id={q.id}
                        type="text"
                        value={answers[q.id] ?? ''}
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Enter your private ownership detail..."
                        className={INPUT_CLASSES}
                      />
                    </div>
                  ))}

                  <div className="space-y-1.5">
                    <label
                      htmlFor="ver-submission-note"
                      className="text-xs font-medium text-slate-200"
                    >
                      Additional Ownership Statement / Context (Optional for Moderator Review)
                    </label>
                    <input
                      id="ver-submission-note"
                      type="text"
                      value={submissionNote}
                      onChange={(e) => setSubmissionNote(e.target.value)}
                      placeholder="e.g., Specific wear marks, serial prefix, or time dropped..."
                      className={INPUT_CLASSES}
                    />
                  </div>

                  {formError ? (
                    <p role="alert" className="text-xs text-rose-400">
                      {formError}
                    </p>
                  ) : null}

                  {lastFeedback && !lastFeedback.passed ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200"
                    >
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <span>{lastFeedback.notes}</span>
                    </div>
                  ) : null}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={attemptMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-60"
                    >
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      {attemptMutation.isPending
                        ? 'Verifying...'
                        : `Submit Verification Attempt (${session.attemptCount + 1} of ${session.maxAttempts})`}
                    </button>
                  </div>
                </form>
              )}

              {/* Authorized Moderator Decision Console */}
              {user?.role === 'moderator' &&
              (session.status === 'pending_review' || session.status === 'escalated') &&
              user.id !== session.claimantId &&
              user.id !== session.lostOwnerId &&
              user.id !== session.foundOwnerId ? (
                <div className="mt-6 rounded-xl border border-violet-400/30 bg-violet-500/8 p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-violet-200">
                    <UserCheck className="h-4 w-4 text-violet-300" aria-hidden="true" />
                    <h3 className="font-display">Authorized Moderator Verification Decision</h3>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    {session.status === 'pending_review'
                      ? 'Matching evidence is not authorization. Review the submitted evidence and record an approval or rejection.'
                      : 'This case was escalated without a successful clue match. It may be rejected here, but cannot be approved without matching evidence.'}
                    {' '}Decisions are recorded in the audit history and notify both participants.
                  </p>
                  {session.submissionNote ? (
                    <p className="mt-2 rounded border border-slate-800 bg-[#090E1A] px-3 py-2 text-xs text-slate-300">
                      <span className="font-semibold text-slate-200">Claimant Note: </span>
                      {session.submissionNote}
                    </p>
                  ) : null}

                  <form
                    onSubmit={reviewForm.handleSubmit((data) =>
                      reviewMutation.mutate({ sessionId: session.id, data }),
                    )}
                    className="mt-4 space-y-3"
                    noValidate
                  >
                    <FormField
                      label="Moderator Decision"
                      htmlFor="mod-review-decision"
                      required
                      error={reviewForm.formState.errors.decision?.message}
                    >
                      <select
                        id="mod-review-decision"
                        className={INPUT_CLASSES}
                        {...reviewForm.register('decision')}
                      >
                        <option value="approve" disabled={session.status !== 'pending_review'}>
                          Approve Verification (Unlock Recovery)
                        </option>
                        <option value="reject">Reject Verification (Deny Claim)</option>
                      </select>
                    </FormField>

                    <FormField
                      label="Audit Decision Rationale"
                      htmlFor="mod-review-notes"
                      required
                      error={reviewForm.formState.errors.notes?.message}
                    >
                      <input
                        id="mod-review-notes"
                        type="text"
                        placeholder="Record evidence check rationale for audit trail..."
                        className={INPUT_CLASSES}
                        {...reviewForm.register('notes')}
                      />
                    </FormField>

                    <button
                      type="submit"
                      disabled={reviewMutation.isPending}
                      className="rounded-lg bg-violet-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-400 disabled:opacity-60"
                    >
                      {reviewMutation.isPending ? 'Recording Decision...' : 'Record Moderator Decision'}
                    </button>
                  </form>
                </div>
              ) : null}

              {/* Attempt & Review History */}
              <div className="mt-6 border-t border-slate-800 pt-4">
                <h3 className="font-display text-xs font-semibold tracking-wider uppercase text-slate-400">
                  Verification Attempt &amp; Decision History ({session.attempts.length})
                </h3>
                {session.attempts.length === 0 && !session.reviewNotes ? (
                  <p className="mt-2 text-xs text-slate-500">
                    No verification attempts recorded yet for this session.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {session.attempts.map((att) => (
                      <li
                        key={att.attemptNumber}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#090E1A] px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-mono-tabular font-semibold text-slate-200">
                            Attempt #{att.attemptNumber}
                          </span>
                          <span className="ml-2 text-slate-400">{att.evaluatorNotes}</span>
                        </div>
                        <span
                          className={`font-mono-tabular rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            att.passed
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {att.passed ? 'Passed' : 'Mismatch'}
                        </span>
                      </li>
                    ))}
                    {session.reviewNotes ? (
                      <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-400/25 bg-violet-500/8 px-3.5 py-2.5 text-xs">
                        <div>
                          <span className="font-mono-tabular font-semibold text-violet-200">
                            Moderator Review ({session.reviewedByName ?? 'Moderator'})
                          </span>
                          <span className="ml-2 text-slate-300">{session.reviewNotes}</span>
                        </div>
                        <span className="font-mono-tabular rounded bg-violet-500/20 px-2 py-0.5 text-[10px] uppercase text-violet-200">
                          {session.status}
                        </span>
                      </li>
                    ) : null}
                  </ul>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </AppShell>
  );
}
