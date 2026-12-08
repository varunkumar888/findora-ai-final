import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  History,
  Lock,
  Mail,
  MapPin,
  PackageCheck,
  ShieldCheck,
} from 'lucide-react';
import {
  handoverCancelSchema,
  handoverScheduleSchema,
  type HandoverCancelInput,
  type HandoverScheduleInput,
  type HandoverStatus,
} from '@findora/shared';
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
  cancelHandoverApi,
  confirmHandoverApi,
  disputeHandoverApi,
  fetchHandovers,
  initiateRecoveryRequest,
  scheduleHandoverApi,
} from '../lib/apiClient';

const SAFE_CAMPUS_SPOTS = [
  'Main Library Ground Floor Security Counter',
  'Student Union Information & Lost-and-Found Booth',
  'Engineering Quad Reception Desk',
  'Campus Safety 24/7 Dispatch Lobby',
];

const TERMINAL_STATES = new Set<HandoverStatus>(['completed', 'cancelled', 'disputed']);

function getHandoverBadgeClass(status: HandoverStatus): string {
  switch (status) {
    case 'completed':
      return 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300';
    case 'cancelled':
    case 'disputed':
      return 'border-rose-400/35 bg-rose-500/12 text-rose-300';
    case 'awaiting_confirmation':
      return 'border-amber-400/35 bg-amber-500/12 text-amber-300';
    default:
      return 'border-cyan-400/30 bg-cyan-500/12 text-cyan-200';
  }
}

export function RecoveryPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialSessionId = searchParams.get('session');
  const queryClient = useQueryClient();

  const [selectedHandoverId, setSelectedHandoverId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [requestSpot, setRequestSpot] = useState(SAFE_CAMPUS_SPOTS[0]!);
  const [requestWindow, setRequestWindow] = useState('Today 17:00 - 17:30');
  const [requestNotes, setRequestNotes] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handoversQuery = useQuery({
    queryKey: ['handovers', user?.id],
    queryFn: () => fetchHandovers(),
    enabled: Boolean(user),
    retry: 1,
  });

  const handovers = handoversQuery.data?.handovers ?? [];
  const activeHandover =
    handovers.find((h) => h.id === selectedHandoverId) ??
    (initialSessionId ? handovers.find((h) => h.verificationSessionId === initialSessionId) : undefined) ??
    handovers[0] ??
    null;

  const scheduleForm = useForm<HandoverScheduleInput>({
    resolver: zodResolver(handoverScheduleSchema),
    defaultValues: {
      campusSafeSpot: SAFE_CAMPUS_SPOTS[0]!,
      scheduledWindow: 'Today 17:00 - 17:30',
      consentContactShare: false,
      proposedNotes: '',
    },
  });

  const cancelForm = useForm<HandoverCancelInput>({
    resolver: zodResolver(handoverCancelSchema),
    defaultValues: { reason: '' },
  });

  useEffect(() => {
    if (activeHandover) {
      scheduleForm.reset({
        campusSafeSpot: activeHandover.campusSafeSpot || SAFE_CAMPUS_SPOTS[0]!,
        scheduledWindow: activeHandover.scheduledWindow || 'Today 17:00 - 17:30',
        consentContactShare: activeHandover.myConsentGiven,
        proposedNotes: activeHandover.proposedNotes ?? '',
      });
    }
  }, [activeHandover?.id, activeHandover?.campusSafeSpot, activeHandover?.scheduledWindow, activeHandover?.myConsentGiven]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['handovers'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['reports'] });
    void queryClient.invalidateQueries({ queryKey: ['moderation-cases'] });
  };

  const requestMutation = useMutation({
    mutationFn: () =>
      initiateRecoveryRequest({
        verificationSessionId: activeHandover!.verificationSessionId,
        campusSafeSpot: requestSpot,
        scheduledWindow: requestWindow,
        notes: requestNotes.trim() || undefined,
      }),
    onSuccess: () => {
      setActionError(null);
      setStatusMessage('Recovery request initiated and counterparty notified.');
      invalidateAll();
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to initiate recovery request.',
      );
    },
  });

  const scheduleMutation = useMutation({
    mutationFn: (data: HandoverScheduleInput) => scheduleHandoverApi(activeHandover!.id, data),
    onSuccess: () => {
      setActionError(null);
      setStatusMessage('Safe handover spot, meetup window, and contact preference persisted.');
      invalidateAll();
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to update handover schedule.',
      );
    },
  });

  const confirmMutation = useMutation({
    mutationFn: () => confirmHandoverApi(activeHandover!.id),
    onSuccess: (res) => {
      setActionError(null);
      setStatusMessage(
        res.status === 'completed'
          ? 'Both parties confirmed recovery. Linked reports are now marked recovered.'
          : 'Your confirmation is recorded. Awaiting counterparty confirmation.',
      );
      invalidateAll();
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to confirm handover.');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (data: HandoverCancelInput) => cancelHandoverApi(activeHandover!.id, data),
    onSuccess: () => {
      setActionError(null);
      cancelForm.reset({ reason: '' });
      setStatusMessage('Recovery handover cancelled and counterparty notified.');
      invalidateAll();
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to cancel handover.');
    },
  });

  const disputeMutation = useMutation({
    mutationFn: (reason: string) => disputeHandoverApi(activeHandover!.id, reason),
    onSuccess: (res) => {
      setActionError(null);
      setDisputeReason('');
      setStatusMessage(`Dispute escalated to Campus Moderators (${res.moderationCaseId}).`);
      invalidateAll();
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : 'Unable to escalate dispute.');
    },
  });

  const isVerified = activeHandover?.verificationStatus === 'verified';
  const isTerminal = activeHandover ? TERMINAL_STATES.has(activeHandover.status) : false;
  const userIsOwner = Boolean(user && activeHandover && user.id === activeHandover.ownerId);
  const userIsFinder = Boolean(user && activeHandover && user.id === activeHandover.finderId);
  const isParticipant = userIsOwner || userIsFinder;
  const myConfirmed = userIsOwner
    ? activeHandover?.ownerConfirmed
    : userIsFinder
      ? activeHandover?.finderConfirmed
      : false;

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="font-mono-tabular text-[11px] font-semibold tracking-wider uppercase text-cyan-300">
              Safe Recovery Coordination · Mutual Consent &amp; Audit
            </span>
            <h1 className="font-display mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
              Recovery &amp; Handover Management
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Coordinate public campus desk handovers, confirm mutual receipt, and keep personal contact info hidden until verification and dual consent.
            </p>
          </div>
          <PrivacyShieldBadge label="PII Masked Until Verified + Consent" />
        </div>

        {actionError ? (
          <div className="mb-4">
            <ErrorNotice title="Recovery Action Blocked" message={actionError} />
          </div>
        ) : null}

        {statusMessage ? (
          <div
            role="status"
            className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
          >
            {statusMessage}
          </div>
        ) : null}

        {!authLoading && !user ? (
          <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
              <Lock className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display mt-4 text-lg font-semibold text-slate-100">
              Sign In to Manage Recovery &amp; Handovers
            </h2>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              Only verified report participants and campus moderators may access custody schedules or contact disclosures.
            </p>
            <Link
              to="/auth"
              className="mt-5 inline-block rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300"
            >
              Sign In at /auth
            </Link>
          </section>
        ) : authLoading || handoversQuery.isLoading ? (
          <PanelSkeleton rows={5} />
        ) : handoversQuery.isError ? (
          <ErrorNotice
            title="Could not load recovery workflows"
            message={
              handoversQuery.error instanceof ApiClientError
                ? handoversQuery.error.message
                : 'Unable to fetch handover records.'
            }
            onRetry={() => void handoversQuery.refetch()}
          />
        ) : !activeHandover ? (
          <EmptyInvestigationState
            title="No recovery handovers yet"
            description="Complete blind ownership verification for a candidate match to unlock safe campus handover scheduling."
            actionLabel="Go to Verification Center"
            onAction={() => navigate('/verification')}
          />
        ) : (
          <div className="space-y-6">
            {handovers.length > 1 ? (
              <div className="flex flex-wrap gap-2">
                {handovers.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setSelectedHandoverId(h.id);
                      setActionError(null);
                      setStatusMessage(null);
                    }}
                    className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                      h.id === activeHandover.id
                        ? 'border-cyan-400/45 bg-[#131B2E] text-cyan-100'
                        : 'border-slate-800 bg-[#0D1322] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className="font-mono-tabular block text-[10px] text-cyan-300">
                      {h.id} · {h.status.replace(/_/g, ' ')}
                    </span>
                    <span className="font-medium">{h.itemTitle}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {/* Status & Coordination Card */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div>
                  <span className="font-mono-tabular text-xs text-cyan-300">
                    {activeHandover.id} · Session {activeHandover.verificationSessionId}
                  </span>
                  <h2 className="font-display mt-1 text-lg font-semibold text-slate-100">
                    {activeHandover.itemTitle}
                  </h2>
                </div>
                <span
                  data-testid="handover-status-badge"
                  className={`font-mono-tabular rounded-md border px-3 py-1 text-xs uppercase ${getHandoverBadgeClass(activeHandover.status)}`}
                >
                  Status: {activeHandover.status.replace(/_/g, ' ')}
                </span>
              </div>

              {/* Conditional Counterparty Email Disclosure */}
              <div className="mt-4 rounded-xl border border-slate-800 bg-[#090E1A] p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                    <Mail className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                    Counterparty Contact Visibility
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {activeHandover.mutualContactConsent && activeHandover.counterpartyEmail
                      ? activeHandover.counterpartyEmail
                      : 'Hidden until verified + both parties consent'}
                  </span>
                </div>
              </div>

              {!isVerified ? (
                <div className="mt-5 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-100">
                  <div className="flex items-start gap-2.5">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Ownership Verification Required Before Handover</p>
                      <p className="mt-1 text-amber-100/85">
                        {activeHandover.verificationStatus === 'pending_review'
                          ? 'Ownership evidence matched, but a campus moderator must approve it before recovery or contact sharing is allowed.'
                          : activeHandover.verificationStatus === 'expired'
                            ? 'The ownership verification expired. This handover cannot proceed; start a new verification request if appropriate.'
                            : `Handover scheduling and contact consent remain locked until a campus moderator approves ${activeHandover.verificationSessionId} (currently ${activeHandover.verificationStatus.replace(/_/g, ' ')}).`}
                      </p>
                      <Link
                        to={`/verification?session=${encodeURIComponent(activeHandover.verificationSessionId)}`}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        {activeHandover.verificationStatus === 'pending_review'
                          ? 'View Moderator Review'
                          : 'Complete Verification'}
                      </Link>
                    </div>
                  </div>
                </div>
              ) : activeHandover.status === 'awaiting_verification' ? (
                <div className="mt-5 space-y-4 rounded-xl border border-cyan-400/30 bg-cyan-500/8 p-5">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-cyan-200">
                      Verification Passed — Ready to Initiate Recovery Request
                    </h3>
                    <p className="mt-1 text-xs text-slate-300">
                      Propose your initial public campus safe spot and availability window to notify the counterparty.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-300">Campus Safe Handover Spot</span>
                      <select
                        value={requestSpot}
                        onChange={(e) => setRequestSpot(e.target.value)}
                        className={INPUT_CLASSES}
                      >
                        {SAFE_CAMPUS_SPOTS.map((spot) => (
                          <option key={spot} value={spot}>
                            {spot}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-300">Proposed Meetup Window</span>
                      <input
                        type="text"
                        value={requestWindow}
                        onChange={(e) => setRequestWindow(e.target.value)}
                        className={INPUT_CLASSES}
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-300">Coordination Notes (Optional)</span>
                    <input
                      type="text"
                      value={requestNotes}
                      onChange={(e) => setRequestNotes(e.target.value)}
                      placeholder="e.g., Check in at security desk front counter"
                      className={INPUT_CLASSES}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={requestMutation.isPending || !isParticipant}
                    onClick={() => requestMutation.mutate()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50"
                  >
                    <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {requestMutation.isPending ? 'Initiating...' : 'Initiate Recovery Request'}
                  </button>
                </div>
              ) : activeHandover.status === 'completed' ? (
                <div className="mt-5 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-5">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-emerald-200">
                        Recovery Completed
                      </h3>
                      <p className="mt-1 text-xs text-slate-300">
                        Both owner and finder confirmed item return at {activeHandover.campusSafeSpot}. Linked lost/found reports have been marked recovered.
                      </p>
                    </div>
                  </div>
                </div>
              ) : activeHandover.status === 'cancelled' ? (
                <div className="mt-5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-5 text-xs text-rose-200">
                  <p className="font-semibold">Recovery Handover Cancelled</p>
                  <p className="mt-1 text-rose-100/85">
                    Reason: {activeHandover.cancellationReason ?? 'Cancelled by participant.'}
                  </p>
                </div>
              ) : activeHandover.status === 'disputed' ? (
                <div className="mt-5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-5 text-xs text-rose-200">
                  <p className="font-semibold">Handover Disputed &amp; Paused</p>
                  <p className="mt-1 text-rose-100/85">
                    Reason: {activeHandover.disputeReason ?? 'Escalated to Campus Moderators.'}
                  </p>
                </div>
              ) : null}

              {/* Active Scheduling & Confirmation Forms */}
              {isVerified && isParticipant && !isTerminal && activeHandover.status !== 'awaiting_verification' ? (
                <div className="mt-6 space-y-6">
                  <form
                    onSubmit={scheduleForm.handleSubmit((data) => scheduleMutation.mutate(data))}
                    className="space-y-4"
                    noValidate
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField
                        label="Public Campus Safe Handover Spot"
                        htmlFor="handover-spot"
                        required
                        error={scheduleForm.formState.errors.campusSafeSpot?.message}
                      >
                        <select
                          id="handover-spot"
                          className={INPUT_CLASSES}
                          {...scheduleForm.register('campusSafeSpot')}
                        >
                          {SAFE_CAMPUS_SPOTS.map((spot) => (
                            <option key={spot} value={spot}>
                              {spot}
                            </option>
                          ))}
                        </select>
                      </FormField>

                      <FormField
                        label="Scheduled Time Window"
                        htmlFor="handover-window"
                        required
                        error={scheduleForm.formState.errors.scheduledWindow?.message}
                      >
                        <input
                          id="handover-window"
                          type="text"
                          className={INPUT_CLASSES}
                          {...scheduleForm.register('scheduledWindow')}
                        />
                      </FormField>
                    </div>

                    <label className="flex items-start gap-2.5 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-[#090E1A] accent-cyan-400"
                        {...scheduleForm.register('consentContactShare')}
                      />
                      <span>
                        I explicitly consent to sharing my campus email once both parties opt in.
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={scheduleMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
                    >
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      {scheduleMutation.isPending ? 'Saving...' : 'Update Handover Coordination'}
                    </button>
                  </form>

                  {/* Dual-Party Confirmation */}
                  <div className="rounded-xl border border-slate-800 bg-[#090E1A] p-4">
                    <h3 className="font-display text-sm font-semibold text-slate-100">
                      Mutual Recovery Confirmation
                    </h3>
                    <p className="mt-1 text-xs text-slate-400">
                      Both owner and finder must confirm handover before completion.
                    </p>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => confirmMutation.mutate()}
                        disabled={!userIsOwner || activeHandover.ownerConfirmed || confirmMutation.isPending}
                        className={`flex items-center justify-between rounded-lg border px-4 py-3 text-xs font-medium transition ${
                          activeHandover.ownerConfirmed
                            ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200'
                            : userIsOwner
                              ? 'border-cyan-400/40 bg-[#131B2E] text-slate-100 hover:bg-cyan-500/15'
                              : 'border-slate-800 bg-[#090E1A] text-slate-500 opacity-60'
                        }`}
                      >
                        <span>
                          Owner Receipt {activeHandover.ownerConfirmed ? '(Confirmed)' : ''}
                        </span>
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => confirmMutation.mutate()}
                        disabled={!userIsFinder || activeHandover.finderConfirmed || confirmMutation.isPending}
                        className={`flex items-center justify-between rounded-lg border px-4 py-3 text-xs font-medium transition ${
                          activeHandover.finderConfirmed
                            ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200'
                            : userIsFinder
                              ? 'border-cyan-400/40 bg-[#131B2E] text-slate-100 hover:bg-cyan-500/15'
                              : 'border-slate-800 bg-[#090E1A] text-slate-500 opacity-60'
                        }`}
                      >
                        <span>
                          Finder Handover {activeHandover.finderConfirmed ? '(Confirmed)' : ''}
                        </span>
                        <PackageCheck className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {myConfirmed ? (
                      <p className="mt-2.5 text-[11px] text-emerald-300">
                        Your confirmation is recorded; waiting for counterparty confirmation.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            {/* Cancel & Dispute Escalation (Non-Terminal Only) */}
            {isParticipant && !isTerminal ? (
              <div className="grid gap-6 sm:grid-cols-2">
                <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                    <Ban className="h-4 w-4" aria-hidden="true" />
                    <h2 className="font-display">Cancel Recovery</h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Cancel if meetup arrangements cannot proceed.
                  </p>
                  <form
                    onSubmit={cancelForm.handleSubmit((data) => cancelMutation.mutate(data))}
                    className="mt-3 space-y-3"
                    noValidate
                  >
                    <input
                      type="text"
                      aria-label="Cancellation reason"
                      placeholder="Reason for cancellation (min 5 chars)..."
                      className={INPUT_CLASSES}
                      {...cancelForm.register('reason')}
                    />
                    {cancelForm.formState.errors.reason ? (
                      <p className="text-xs text-rose-400">
                        {cancelForm.formState.errors.reason.message}
                      </p>
                    ) : null}
                    <button
                      type="submit"
                      disabled={cancelMutation.isPending}
                      className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-4 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {cancelMutation.isPending ? 'Cancelling...' : 'Cancel Handover'}
                    </button>
                  </form>
                </section>

                <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-300">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <h2 className="font-display">Report Handover Dispute</h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Flagging a dispute pauses release and escalates to Campus Moderators.
                  </p>
                  <div className="mt-3 space-y-3">
                    <input
                      type="text"
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Describe mismatch at handover desk..."
                      aria-label="Dispute reason"
                      className={INPUT_CLASSES}
                    />
                    <button
                      type="button"
                      disabled={disputeReason.trim().length < 5 || disputeMutation.isPending}
                      onClick={() => disputeMutation.mutate(disputeReason.trim())}
                      className="rounded-lg border border-rose-500/35 bg-rose-500/15 px-4 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      {disputeMutation.isPending ? 'Escalating...' : 'Escalate Dispute'}
                    </button>
                  </div>
                </section>
              </div>
            ) : null}

            {/* Auditable Recovery History */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#0D1322] p-5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Recovery &amp; Handover Audit History ({activeHandover.history.length})
                </h2>
              </div>
              {activeHandover.history.length === 0 ? (
                <p className="mt-3 text-xs text-slate-400">No handover transitions logged yet.</p>
              ) : (
                <ol className="mt-4 space-y-3 border-l border-slate-800 pl-4">
                  {activeHandover.history.map((evt) => (
                    <li key={evt.id} className="relative text-xs">
                      <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-cyan-400 ring-4 ring-[#0D1322]" />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-tabular font-semibold text-cyan-300">
                          {evt.eventType} ({evt.fromStatus ? `${evt.fromStatus} -> ` : ''}
                          {evt.toStatus})
                        </span>
                        <span className="font-mono-tabular text-[10px] text-slate-500">
                          {evt.actorName} ({evt.actorRole}) · {evt.createdAt}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{evt.detail}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
