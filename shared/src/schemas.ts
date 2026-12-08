import { z } from 'zod';

export const ITEM_CATEGORY_OPTIONS = [
  { value: 'audio', label: 'Audio & Headphones' },
  { value: 'electronics', label: 'Laptops & Electronics' },
  { value: 'accessories', label: 'Sleeves, Chargers & Accessories' },
  { value: 'bags', label: 'Backpacks & Bags' },
  { value: 'drinkware', label: 'Bottles & Drinkware' },
  { value: 'keys_cards', label: 'Keys & Campus ID Cards' },
  { value: 'books_notes', label: 'Books & Notebooks' },
  { value: 'apparel', label: 'Jackets & Apparel' },
  { value: 'other', label: 'Other Personal Items' },
] as const;

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGES_PER_REPORT = 4;

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export const signupSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter your full name (min 2 characters)').max(80),
    email: z.string().trim().email('Enter a valid email address'),
    campusId: z
      .string()
      .trim()
      .min(4, 'Campus ID must be at least 4 characters')
      .max(24)
      .regex(/^[A-Za-z0-9-]+$/, 'Campus ID may only contain letters, numbers, and hyphens'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const passwordResetSchema = z.object({
  email: z.string().trim().email('Enter the email associated with your account'),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i, 'Reset link token is invalid'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters'),
});

export const reportLostStep1Schema = z.object({
  title: z.string().trim().min(4, 'Item name must be at least 4 characters').max(120),
  category: z.enum([
    'electronics',
    'audio',
    'accessories',
    'bags',
    'drinkware',
    'keys_cards',
    'books_notes',
    'apparel',
    'other',
  ]),
  color: z.string().trim().min(2, 'Specify primary color').max(40),
  brand: z.string().trim().max(60).optional().or(z.literal('')),
  model: z.string().trim().max(60).optional().or(z.literal('')),
  description: z
    .string()
    .trim()
    .min(20, 'Describe visible features in at least 20 characters so agents can match accurately')
    .max(1200),
  distinguishingFeatures: z.string().trim().max(400).optional().or(z.literal('')),
});

export const reportLostStep2Schema = z.object({
  campusZoneId: z.string().min(1, 'Select the campus zone where the item was last seen'),
  locationDetail: z.string().trim().min(3, 'Provide general building or area context').max(160),
  eventAt: z.string().min(1, 'Select approximate lost date and time'),
});

export const reportLostStep3Schema = z.object({
  privateCluePrompt: z
    .string()
    .trim()
    .min(8, 'Provide a private verification detail (e.g. lockscreen wallpaper, engraving, or pouch contents)')
    .max(300),
  privateClueAnswer: z
    .string()
    .trim()
    .min(2, 'Provide the secret answer used to verify your ownership')
    .max(120),
  contactPreference: z.enum(['in_app_only', 'campus_desk_mediation', 'email_after_verify']),
  privacyAck: z.boolean().refine((val) => val === true, {
    message: 'Confirm that your private clues will remain isolated from public listings',
  }),
});

export const reportLostSchema = reportLostStep1Schema
  .merge(reportLostStep2Schema)
  .merge(reportLostStep3Schema);

export const reportFoundSchema = z.object({
  title: z.string().trim().min(4, 'Provide a concise item title').max(120),
  category: z.enum([
    'electronics',
    'audio',
    'accessories',
    'bags',
    'drinkware',
    'keys_cards',
    'books_notes',
    'apparel',
    'other',
  ]),
  color: z.string().trim().min(2, 'Specify visible color').max(40),
  brand: z.string().trim().max(60).optional().or(z.literal('')),
  description: z
    .string()
    .trim()
    .min(15, 'Describe visible outer details only (min 15 characters)')
    .max(1200),
  campusZoneId: z.string().min(1, 'Select the campus zone where you found the item'),
  eventAt: z.string().min(1, 'Select when you found the item'),
  custodyStatus: z.enum([
    'held_by_finder',
    'library_security_desk',
    'student_union_lost_found',
    'campus_safety_office',
  ]),
  handoverPreference: z.string().trim().min(4, 'Specify a public campus handover preference').max(160),
  noSensitiveContentsAck: z.boolean().refine((val) => val === true, {
    message: 'Confirm you have omitted private wallet/ID/device contents from the public description',
  }),
});

export const verificationCreateSchema = z.object({
  lostReportId: z.string().min(4, 'lostReportId is required'),
  foundReportId: z.string().min(4, 'foundReportId is required'),
  submissionNote: z.string().trim().max(400).optional(),
});

export const verificationReviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  notes: z.string().trim().min(5, 'Provide clear review rationale (min 5 characters)').max(500),
});

export const handoverRequestSchema = z.object({
  verificationSessionId: z.string().min(4, 'verificationSessionId is required'),
  campusSafeSpot: z.string().trim().min(3).max(160).optional(),
  scheduledWindow: z.string().trim().min(5).max(120).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const handoverScheduleSchema = z.object({
  campusSafeSpot: z.string().min(3, 'Select a public campus safe handover spot'),
  scheduledWindow: z.string().trim().min(5, 'Specify a proposed date and time window').max(120),
  consentContactShare: z.boolean(),
  proposedNotes: z.string().trim().max(300).optional(),
});

export const handoverCancelSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a cancellation reason (min 5 characters)').max(400),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type SignupInput = z.infer<typeof signupSchema>;
export type PasswordResetInput = z.infer<typeof passwordResetSchema>;
export type PasswordResetConfirmInput = z.infer<typeof passwordResetConfirmSchema>;
export type ReportLostInput = z.infer<typeof reportLostSchema>;
export type ReportFoundInput = z.infer<typeof reportFoundSchema>;
export type VerificationCreateInput = z.infer<typeof verificationCreateSchema>;
export type VerificationReviewInput = z.infer<typeof verificationReviewSchema>;
export type HandoverRequestInput = z.infer<typeof handoverRequestSchema>;
export type HandoverScheduleInput = z.infer<typeof handoverScheduleSchema>;
export type HandoverCancelInput = z.infer<typeof handoverCancelSchema>;
