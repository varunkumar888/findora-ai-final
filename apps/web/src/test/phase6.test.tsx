import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AuthProvider } from '../context/AuthContext';
import { DemoWorkspaceProvider } from '../context/DemoWorkspaceContext';
import { NotificationsPage } from '../pages/NotificationsPage';
import { VerificationCenterPage } from '../pages/VerificationCenterPage';
import { RecoveryPage } from '../pages/RecoveryPage';

const STUDENT_USER = {
  id: 'USR-STU-1',
  fullName: 'Maya Chen',
  email: 'maya.chen@campus.edu',
  role: 'student',
  campusId: 'STU-419',
};

const MOD_USER = {
  id: 'USR-MOD-1',
  fullName: 'Alex Rivera',
  email: 'mod.safety@campus.edu',
  role: 'moderator',
  campusId: 'MOD-04',
};

function renderPage(ui: React.ReactElement, initialPath = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <DemoWorkspaceProvider>
          <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
        </DemoWorkspaceProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 6 Connected Workflow Frontend Tests', () => {
  it('surfaces API session-check failures instead of presenting them as ordinary sign-out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: 'DB_ERROR', message: 'API unavailable' } }), {
          status: 503,
        }),
      ),
    );

    renderPage(<NotificationsPage />, '/notifications');
    expect(await screen.findByText(/Session status unavailable: API unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
  });

  it('NotificationsPage displays error retry state cleanly on API failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/auth/me')) {
          return new Response(JSON.stringify({ user: STUDENT_USER, csrfToken: 'c1' }), { status: 200 });
        }
        if (url.includes('/api/notifications')) {
          return new Response(
            JSON.stringify({ error: { code: 'DB_ERROR', message: 'Notifications store unavailable' } }),
            { status: 500 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderPage(<NotificationsPage />, '/notifications');
    expect(
      await screen.findByText(/Unable to load notifications/i, {}, { timeout: 3500 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Notifications store unavailable/i)).toBeInTheDocument();
  });

  it('VerificationCenterPage allows moderator approval and updates verification status + history', async () => {
    const user = userEvent.setup();
    let status = 'pending_review';
    let reviewNotes: string | null = null;
    let reviewedByName: string | null = null;
    const reviewCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/auth/me')) {
          return new Response(JSON.stringify({ user: MOD_USER, csrfToken: 'c-mod' }), { status: 200 });
        }
        if (url.includes('/api/auth/csrf')) {
          return new Response(JSON.stringify({ csrfToken: 'c-mod' }), { status: 200 });
        }
        if (url.includes('/api/notifications')) {
          return new Response(JSON.stringify({ notifications: [], unreadCount: 0 }), { status: 200 });
        }
        if (url.includes('/api/verifications/VER-MOD-1/review') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body ?? '{}')) as { decision: string; notes: string };
          reviewCalls.push(body.decision);
          status = body.decision === 'approve' ? 'verified' : 'rejected';
          reviewNotes = body.notes;
          reviewedByName = MOD_USER.fullName;
          return new Response(JSON.stringify({ ok: true, id: 'VER-MOD-1', status, reviewNotes }), {
            status: 200,
          });
        }
        if (url.includes('/api/verifications')) {
          return new Response(
            JSON.stringify({
              sessions: [
                {
                  id: 'VER-MOD-1',
                  lostReportId: 'RPT-L1',
                  foundReportId: 'RPT-F1',
                  claimantId: STUDENT_USER.id,
                  lostOwnerId: STUDENT_USER.id,
                  foundOwnerId: 'USR-FND-1',
                  itemTitle: 'Dell XPS 13 Laptop',
                  status,
                  attemptCount: 1,
                  maxAttempts: 3,
                  escalationReason: null,
                  reviewedByName,
                  reviewNotes,
                  questions: [],
                  attempts: [],
                  createdAt: '2026-12-08T10:00:00Z',
                  updatedAt: '2026-12-08T10:05:00Z',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderPage(<VerificationCenterPage />, '/verification?session=VER-MOD-1');
    expect(await screen.findByText(/Authorized Moderator Verification Decision/i)).toBeInTheDocument();

    // Validation requires rationale >= 5 chars
    await user.click(screen.getByRole('button', { name: /Record Moderator Decision/i }));
    expect(await screen.findByText(/Provide clear review rationale/i)).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(/Audit Decision Rationale/i),
      'Verified original university asset tag receipt.',
    );
    await user.click(screen.getByRole('button', { name: /Record Moderator Decision/i }));

    await waitFor(() => expect(reviewCalls).toEqual(['approve']));
    expect(await screen.findByText(/Proceed to Recovery Handover/i)).toBeInTheDocument();
    expect(screen.getByText(/Moderator Review \(Alex Rivera\)/i)).toBeInTheDocument();
  });

  it('RecoveryPage initiates verified recovery, confirms owner receipt, and renders audit history', async () => {
    const user = userEvent.setup();
    let handoverStatus = 'awaiting_verification';
    let ownerConfirmed = false;
    const history: Array<{
      id: string;
      handoverId: string;
      actorName: string;
      actorRole: string;
      eventType: string;
      fromStatus: string | null;
      toStatus: string;
      detail: string;
      createdAt: string;
    }> = [
      {
        id: 'HE-1',
        handoverId: 'HND-LIVE-1',
        actorName: 'Maya Chen',
        actorRole: 'student',
        eventType: 'HANDOVER_CREATED_LOCKED',
        fromStatus: null,
        toStatus: 'awaiting_verification',
        detail: 'Initialized pending verification.',
        createdAt: '2026-12-08T10:00:00Z',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/auth/me')) {
          return new Response(JSON.stringify({ user: STUDENT_USER, csrfToken: 'c-stu' }), { status: 200 });
        }
        if (url.includes('/api/auth/csrf')) {
          return new Response(JSON.stringify({ csrfToken: 'c-stu' }), { status: 200 });
        }
        if (url.includes('/api/notifications')) {
          return new Response(JSON.stringify({ notifications: [], unreadCount: 0 }), { status: 200 });
        }
        if (url.endsWith('/api/handovers') && init?.method === 'POST') {
          handoverStatus = 'requested';
          history.push({
            id: 'HE-2',
            handoverId: 'HND-LIVE-1',
            actorName: 'Maya Chen',
            actorRole: 'student',
            eventType: 'RECOVERY_REQUESTED',
            fromStatus: 'awaiting_verification',
            toStatus: 'requested',
            detail: 'Recovery initiated.',
            createdAt: '2026-12-08T10:02:00Z',
          });
          return new Response(JSON.stringify({ handoverId: 'HND-LIVE-1', status: 'requested' }), { status: 201 });
        }
        if (url.includes('/api/handovers/HND-LIVE-1/confirm') && init?.method === 'POST') {
          ownerConfirmed = true;
          handoverStatus = 'awaiting_confirmation';
          history.push({
            id: 'HE-3',
            handoverId: 'HND-LIVE-1',
            actorName: 'Maya Chen',
            actorRole: 'student',
            eventType: 'PARTY_CONFIRMED_RECEIPT',
            fromStatus: 'requested',
            toStatus: 'awaiting_confirmation',
            detail: 'Owner confirmed receipt.',
            createdAt: '2026-12-08T10:05:00Z',
          });
          return new Response(
            JSON.stringify({ ok: true, ownerConfirmed: true, finderConfirmed: false, status: 'awaiting_confirmation' }),
            { status: 200 },
          );
        }
        if (url.includes('/api/handovers')) {
          return new Response(
            JSON.stringify({
              handovers: [
                {
                  id: 'HND-LIVE-1',
                  verificationSessionId: 'VER-LIVE-1',
                  verificationStatus: 'verified',
                  lostReportId: 'RPT-L1',
                  foundReportId: 'RPT-F1',
                  ownerId: STUDENT_USER.id,
                  finderId: 'USR-FND-1',
                  itemTitle: 'Hydro Flask Robotics Bottle',
                  campusSafeSpot: 'Main Library Ground Floor Security Counter',
                  scheduledWindow: 'Today 17:00 - 17:30',
                  status: handoverStatus,
                  ownerConfirmed,
                  finderConfirmed: false,
                  myConsentGiven: false,
                  mutualContactConsent: false,
                  counterpartyEmail: null,
                  history,
                  updatedAt: '2026-12-08T10:05:00Z',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderPage(<RecoveryPage />, '/recovery');
    expect(await screen.findByText(/Verification Passed — Ready to Initiate Recovery Request/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Initiate Recovery Request/i }));
    expect(await screen.findByTestId('handover-status-badge')).toHaveTextContent(/Status: requested/i);

    await user.click(screen.getByRole('button', { name: /Owner Receipt/i }));
    expect(await screen.findByTestId('handover-status-badge')).toHaveTextContent(
      /Status: awaiting confirmation/i,
    );
    expect(screen.getByText(/PARTY_CONFIRMED_RECEIPT/i)).toBeInTheDocument();
  });
});
