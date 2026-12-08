export const DEMO_MODERATOR_USER_ID = 'USR-DEMO-MOD';
export const DEMO_MODERATOR_EMAIL = 'mod.safety@campus.edu';

export function isDemoModeratorAccount(account: { id: string; email: string }): boolean {
  return (
    account.id === DEMO_MODERATOR_USER_ID ||
    account.email.toLowerCase() === DEMO_MODERATOR_EMAIL
  );
}
