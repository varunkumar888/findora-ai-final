# Findora AI — Pilot Participant User Guide

Welcome to the Findora AI Campus Lost & Found Pilot. This guide explains how to report items, interpret AI match suggestions safely, verify ownership, and coordinate secure recovery.

---

## 1. Creating an Account & Signing In
1. Navigate to **Account & Session (`/auth`)** and select **Create Account**.
2. Enter your full name, email address, campus ID, and an 8+ character password.
3. Sessions use secure `HttpOnly` cookies. Always click **Sign Out** when using a shared computer.

## 2. Reporting a Lost Item (`/report/lost`)
- **Step 1 (Visual Profile):** Provide a clear title, category, primary color, optional brand/model, and public appearance notes (stickers, scratches, strap color). **Never put secret serial numbers, passwords, or private proof here.**
- **Step 2 (Location & Time):** Select the generalized Campus Zone and approximate time window. You may optionally upload up to **4 reference photos** (`JPEG`, `PNG`, or `WebP`, max `5 MB` each; EXIF location metadata is automatically stripped).
- **Step 3 (Private Proof):** Enter a blind question (`Private Clue Prompt`) and secret answer (`Secret Ownership Answer`, e.g., engraved initials, asset tag, lockscreen wallpaper). This answer is HMAC-hashed and **never shown publicly or to finders**.

## 3. Reporting a Found Item (`/report/found`)
- Describe only **outer physical characteristics** and where/when the item was found.
- Select custody location (`held safely by finder` or campus desk) and check the box confirming **you omitted private IDs, wallet contents, or secret screen info**.

## 4. Understanding Match Discovery (`/matches`) & Investigation Console (`/workspace`)
- Match Discovery ranks potential candidates using an **Evidence Match Index (0–100)** combining visual similarity, semantic description overlap, and campus proximity/timing.
- **Important:** A high score does **not** prove ownership and never authorizes item handover. Missing photos are re-normalized rather than scored zero and clearly noted under *Missing Evidence*.
- On `/matches`, click **Proceed to Ownership Verification** on a candidate pair to start a blind verification challenge.

## 5. Ownership Verification (`/verification`)
- Answer the blind prompt(s) without seeing stored secret values. You have **3 attempts**; 3 mismatches automatically lock and escalate the claim to Campus Moderators.
- A matching clue changes the status to **pending moderator review**. A correct answer is evidence, not permission to possess the item. Only an independent moderator may approve the claim.
- Verification sessions expire after **7 days**. Expired, rejected, cancelled, or disputed cases cannot proceed to handover.

## 6. Notifications (`/notifications`) & Safe Recovery (`/recovery`)
- Notifications alert you when matches appear, verification is approved/rejected, or recovery schedules change. Email/push notifications are not enabled in this pilot—check **Notifications** inside the app.
- After a moderator approves and verification shows **`verified`**, open **Recovery Handover (`/recovery`)**:
  1. Initiate or propose a **public campus safe handover spot** and time window.
  2. Optionally check **consent to share email** (emails remain masked until **both** owner and finder explicitly consent).
  3. After meeting safely, **both owner and finder** must click confirmation (`Owner Receipt` / `Finder Handover`) to mark the recovery `completed`.
  4. Use **Cancel Recovery** or **Report Handover Dispute** if arrangements fail or custody is disputed.
