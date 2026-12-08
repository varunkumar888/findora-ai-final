# Findora AI — 3–5 Minute Demo Script

**Scenario:** Use synthetic seeded lost/found reports to show private ownership evidence, moderator decision, and dual-party handover. This is a timed presentation outline, not a browser-verified recording.

Run `npm ci` once from the repository root before starting the services.

## Start locally without touching an existing database

Open PowerShell at the repository root. This uses a separate demo database and upload folder; it does not delete or reset existing data.

**Terminal 1 — API**

```powershell
$env:NODE_ENV = 'development'
$env:SEED_DEMO_DATA = 'true'
$env:DATABASE_PATH = "$PWD\data\findora-hackathon-demo.sqlite"
$env:UPLOAD_STORAGE_DIR = "$PWD\storage\findora-hackathon-demo"
npm run dev:api
```

**Terminal 2 — web**

```powershell
Remove-Item Env:VITE_API_BASE_URL -ErrorAction SilentlyContinue
npm run dev:web
```

Open `http://localhost:5173`. Vite proxies `/api` to the local API on port `3001`. If that isolated database already exists, use its existing records; do not delete it to reseed.

## Timed walkthrough

### 0:00–0:35 — The problem and privacy boundary

Show the landing/dashboard. Say: “A visual match can suggest a candidate, but it cannot prove ownership. Findora separates public item descriptions from private ownership clues and requires a human moderator before recovery.”

### 0:35–1:15 — Find a candidate and inspect the evidence

Use the development demo-login controls to sign in as the seeded student. Open the pre-seeded lost report/investigation or Match Discovery. Point to the ranked candidate and its supporting, conflicting, and missing evidence. Explain that scores are advisory and do not authorize a handover.

### 1:15–2:00 — Submit private ownership evidence

Open the seeded session in Verification Center. Enter the local demo challenge answer privately (do not put it on a slide, recording, or public screen). Show that a correct answer changes the status to **pending review**, not verified. Point out the notice that evidence matching is not permission to take the item.

### 2:00–2:50 — Moderator decision

Sign out and use the development demo-login controls for the seeded moderator. Open the moderator console and its Ownership Verification Reviews queue. Open the case, review the evidence and attempt history, then approve with a concise rationale. Mention that the reviewer and timestamp are audited and the participants are notified. Production blocks all demo-login and demo-seeding behavior.

### 2:50–4:15 — Safe recovery and completion

Sign in as the claimant again. Open Recovery, initiate the request, choose a public campus desk and time, and schedule the handover. Switch to the finder account and confirm receipt; return to the claimant and confirm. Show the completed state and handover history. Explain that both parties must confirm and contact sharing remains separately consented.

### 4:15–4:45 — Honest limits

Close with: “The automated tests and local synthetic benchmark pass. Synthetic data is not real-world accuracy. We have not performed browser E2E, a live deployment, a real email-provider delivery, or a campus pilot.”

## Presenter notes

- The seeded case and credentials are development-only; never use demo accounts in production.
- Keep the private clue answer off-screen and do not expose private report evidence.
- The evaluation numbers and their denominators are in `PILOT_METRICS.md`; label them synthetic whenever shown.
- The current workflow may vary if the isolated database already contains prior demo activity. The script has not been validated in an actual browser run.
