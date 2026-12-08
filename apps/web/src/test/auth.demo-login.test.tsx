import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AuthProvider } from '../context/AuthContext';
import { AuthPage } from '../pages/AuthPage';
import { setCachedCsrfToken } from '../lib/apiClient';

function renderAuthPage(initialEntry = '/auth') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AuthPage />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  setCachedCsrfToken(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Authentication demo login visibility', () => {
  it('shows seeded demo logins in development', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('PROD', false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 })),
    );

    renderAuthPage();

    expect(screen.getByRole('button', { name: /Sign In as Demo Student/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign In as Demo Moderator/ })).toBeInTheDocument();
  });

  it('hides seeded demo logins in production', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 })),
    );

    renderAuthPage();

    expect(screen.queryByText('Seeded Demo Accounts (Real Server Auth):')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign In as Demo Student/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign In as Demo Moderator/ })).not.toBeInTheDocument();
  });

  it('accepts a reset link, removes its fragment from browser history, and confirms the new password', async () => {
    const token = 'a'.repeat(64);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/me')) {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
      }
      if (url.endsWith('/api/auth/csrf')) {
        return new Response(JSON.stringify({ csrfToken: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/api/auth/password-reset/confirm')) {
        expect(JSON.parse(String(init?.body))).toEqual({
          token,
          newPassword: 'new-password-123',
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected API request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    setCachedCsrfToken(null);

    renderAuthPage(`/auth#resetToken=${token}`);

    expect(await screen.findByLabelText(/New Password/)).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe(''));
    await userEvent.type(screen.getByLabelText(/New Password/), 'new-password-123');
    await userEvent.click(screen.getByRole('button', { name: 'Set New Password' }));

    expect(await screen.findByText(/Your password has been reset/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/password-reset/confirm',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByRole('tab', { name: 'Sign In' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows a clear error when reset email delivery is not configured', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/me')) {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
      }
      if (url.endsWith('/api/auth/csrf')) {
        return new Response(JSON.stringify({ csrfToken: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/api/auth/password-reset/request')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'PASSWORD_RESET_UNAVAILABLE',
              message: 'Password reset email delivery is not configured. Please contact support.',
            },
          }),
          { status: 503 },
        );
      }
      throw new Error(`Unexpected API request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('DEV', false);
    vi.stubEnv('PROD', true);
    setCachedCsrfToken(null);

    renderAuthPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Recover Password' }));
    await userEvent.type(screen.getByLabelText(/Registered Campus Email/), 'student@campus.edu');
    await userEvent.click(screen.getByRole('button', { name: 'Request Password Reset Link' }));

    expect(await screen.findByText(/email delivery is not configured/i)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Password Reset Unavailable');
  });
});
