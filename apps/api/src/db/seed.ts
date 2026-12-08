import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import { loadConfig } from '../config.js';
import { openDatabase, runMigrations } from './database.js';
import {
  extractNormalizedTokenHashes,
  hashPassword,
  hmacNormalizedAnswer,
} from '../security/crypto.js';
import { DEMO_MODERATOR_EMAIL, DEMO_MODERATOR_USER_ID } from '../security/demoAccounts.js';
import { runInvestigationPipeline } from '../ai/investigationService.js';

export function seedDemoDatabase(db: DatabaseSync, config: AppConfig) {
  if (config.nodeEnv === 'production') {
    throw new Error('SECURITY_CONFIG_ERROR: Demo data seeding is forbidden in production.');
  }

  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return { seeded: false };
  }

  db.exec('BEGIN;');
  try {
    const insertUser = db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, role, campus_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    insertUser.run(
      'USR-DEMO-STUDENT',
      'maya.chen@campus.edu',
      hashPassword('FindoraStudent2026!'),
      'Maya Chen',
      'student',
      'STU-2026-419',
    );
    insertUser.run(
      'USR-DEMO-FINDER',
      'jordan.patel@campus.edu',
      hashPassword('FindoraFinder2026!'),
      'Jordan Patel',
      'student',
      'STU-2026-901',
    );
    insertUser.run(
      DEMO_MODERATOR_USER_ID,
      DEMO_MODERATOR_EMAIL,
      hashPassword('FindoraMod2026!'),
      'Alex Rivera',
      'moderator',
      'MOD-04',
    );

    const insertReport = db.prepare(
      `INSERT INTO reports (
        id, reporter_id, report_type, title, category, description, color, brand, model,
        distinguishing_features_json, event_at, campus_zone_id, location_detail_redacted,
        custody_status, handover_preference, contact_preference, status, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    );

    insertReport.run(
      'RPT-DEMO-L419',
      'USR-DEMO-STUDENT',
      'lost',
      'Sony WH-1000XM5 Matte Black Headphones',
      'audio',
      'Left on an oak study table after CS-320 seminar. Matte black finish with a small cyan geometric compass decal on the outer left earcup.',
      'Matte Black',
      'Sony',
      'WH-1000XM5',
      JSON.stringify(['Cyan compass decal on left earcup', 'Braided USB-C cable']),
      '2026-12-08T14:15:00+05:30',
      'eng-quad',
      'Engineering Quad — Study Commons (Exact room private)',
      null,
      null,
      'in_app_only',
      'verification_pending',
    );

    insertReport.run(
      'RPT-DEMO-F901',
      'USR-DEMO-FINDER',
      'found',
      'Black Over-Ear Wireless Headphones',
      'audio',
      'Found unattended on the 2nd floor silent reading desk near the east window. Matte black headphones with a tiny blue compass sticker.',
      'Black',
      null,
      null,
      JSON.stringify(['Small blue compass sticker on earcup', 'Faint hinge scuff']),
      '2026-12-08T15:10:00+05:30',
      'main-lib',
      'Main Library — 2F Reading Room',
      'Main Library Security Desk',
      'Main Library Ground Floor Security Counter',
      'campus_desk_mediation',
      'verification_pending',
    );

    insertReport.run(
      'RPT-DEMO-F902',
      'USR-DEMO-FINDER',
      'found',
      'Dark Gray Wireless Headset (No Case)',
      'audio',
      'Picked up near locker bay B before afternoon intramurals. Plain dark gray earcups, no stickers visible, slightly worn ear pads.',
      'Dark Gray',
      'Bose',
      'QuietComfort',
      JSON.stringify(['Worn ear cushions', 'No decals']),
      '2026-12-08T13:05:00+05:30',
      'north-rec',
      'North Athletic Center — Locker Hall',
      'Recreation Front Desk',
      'North Athletic Front Desk',
      'campus_desk_mediation',
      'active',
    );

    insertReport.run(
      'RPT-DEMO-L414',
      'USR-DEMO-STUDENT',
      'lost',
      'Slate-Blue Insulated Bottle (Robotics Decal)',
      'drinkware',
      '32oz matte slate-navy Hydro Flask left near the robotics lab bench. Has a white hexagon Campus Robotics Club sticker on the lower half.',
      'Slate Blue',
      'Hydro Flask',
      '32oz Wide Mouth',
      JSON.stringify(['White hexagon Robotics Club sticker']),
      '2026-12-08T11:20:00+05:30',
      'eng-quad',
      'Engineering Quad — Lower Atrium',
      null,
      null,
      'in_app_only',
      'investigating',
    );

    insertReport.run(
      'RPT-DEMO-F884',
      'USR-DEMO-FINDER',
      'found',
      'Navy Steel Bottle + Robotics Sticker',
      'drinkware',
      'Found on bench outside Science Commons Cafe. Dark navy insulated bottle featuring a white geometric hexagon robotics club sticker.',
      'Navy Blue',
      'Hydro Flask',
      null,
      JSON.stringify(['White hexagon robotics sticker']),
      '2026-12-08T12:05:00+05:30',
      'sci-commons',
      'Science Commons — West Courtyard Bench',
      'With Finder (Verified Student)',
      'Student Union Info Booth',
      'in_app_only',
      'verification_pending',
    );

    insertReport.run(
      'RPT-DEMO-F903',
      'USR-DEMO-FINDER',
      'found',
      'Charcoal Felt 14" Laptop Sleeve',
      'accessories',
      'Charcoal gray wool-felt laptop sleeve with a brass zipper pull and slight fraying on bottom corner seam.',
      'Charcoal',
      null,
      '14-inch sleeve',
      JSON.stringify(['Brass zipper pull', 'Frayed corner seam']),
      '2026-12-08T14:48:00+05:30',
      'main-lib',
      'Main Library — Help Desk',
      'Main Library Help Desk',
      'Main Library Help Desk',
      'campus_desk_mediation',
      'active',
    );

    // Register real demo evidence image files for visual analysis
    const insertImg = db.prepare(
      `INSERT INTO report_images (id, report_id, uploader_id, storage_key, mime_type, size_bytes, sha256, is_private_evidence)
       VALUES (?, ?, ?, ?, 'image/jpeg', ?, ?, 0)`,
    );
    insertImg.run('IMG-DEMO-L419', 'RPT-DEMO-L419', 'USR-DEMO-STUDENT', 'demo:lost-headphones.jpg', 794645, 'demo-lost-headphones');
    insertImg.run('IMG-DEMO-F901', 'RPT-DEMO-F901', 'USR-DEMO-FINDER', 'demo:found-headphones.jpg', 673278, 'demo-found-headphones');

    db.prepare(
      `INSERT INTO private_item_clues (id, report_id, owner_id, clue_prompt, answer_hash, keywords_hmac_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      'CLUE-DEMO-419',
      'RPT-DEMO-L419',
      'USR-DEMO-STUDENT',
      'Provide the last 4 digits of your headphones serial number or paired Bluetooth device suffix.',
      hmacNormalizedAnswer('7842', config.hmacSecret),
      JSON.stringify(extractNormalizedTokenHashes('7842 silver star braided usb', config.hmacSecret)),
    );

    db.prepare(
      `INSERT INTO verification_sessions (
         id, lost_report_id, found_report_id, claimant_id, item_title, status,
         attempt_count, max_attempts, expires_at
       ) VALUES (?, ?, ?, ?, ?, 'pending', 0, 3, ?)`,
    ).run(
      'VER-DEMO-901',
      'RPT-DEMO-L419',
      'RPT-DEMO-F901',
      'USR-DEMO-STUDENT',
      'Sony WH-1000XM5 Matte Black Headphones',
      new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    );

    db.prepare(
      `INSERT INTO handovers (id, verification_session_id, owner_id, finder_id, item_title, campus_safe_spot, scheduled_window, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'awaiting_verification')`,
    ).run(
      'HND-DEMO-901',
      'VER-DEMO-901',
      'USR-DEMO-STUDENT',
      'USR-DEMO-FINDER',
      'Sony WH-1000XM5 Matte Black Headphones',
      'Main Library Ground Floor Security Counter',
      'Today 17:00 - 17:30',
    );

    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, link_path, is_read, dedup_key, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1)`,
    ).run(
      'NOTIF-DEMO-1',
      'USR-DEMO-STUDENT',
      'verification_required',
      'Demo Ownership Challenge Ready (VER-DEMO-901)',
      'Complete blind ownership verification for the Main Library headphone intake.',
      '/verification',
      'seed:ver-demo-901',
    );

    db.prepare(
      `INSERT INTO moderation_cases (id, target_type, target_id, reported_by_id, title, reason, severity, status)
       VALUES (?, 'verification', 'VER-DEMO-408', 'USR-DEMO-MOD', 'Demo Case: High-Value Laptop Claim Lockout', 'Synthetic demo moderation record showing 3-attempt verification lockout escalation.', 'high', 'open')`,
    ).run('MOD-DEMO-101');

    db.prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_role, action, resource_type, resource_id, metadata_json)
       VALUES (?, 'USR-DEMO-MOD', 'moderator', 'SEED_DEMO_FIXTURES', 'system', 'seed', '{"isDemo":true}')`,
    ).run('AUD-DEMO-01');

    db.exec('COMMIT;');
    return { seeded: true };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export async function runSeedInvestigations(db: DatabaseSync, config: AppConfig) {
  const existing = db.prepare('SELECT COUNT(*) AS cnt FROM investigation_runs').get() as { cnt: number };
  if (existing.cnt > 0) return;
  await runInvestigationPipeline(db, config, 'RPT-DEMO-L419');
  await runInvestigationPipeline(db, config, 'RPT-DEMO-L414');
}

// Allow running directly via `npm --workspace=apps/api run seed`
if (process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js')) {
  const cfg = loadConfig();
  const db = openDatabase(cfg.databasePath);
  runMigrations(db);
  const res = seedDemoDatabase(db, cfg);
  console.log('Seed result:', res);
  db.close();
}
