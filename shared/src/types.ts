export type UserRole = 'student' | 'moderator';

export type ReportType = 'lost' | 'found';

export type ItemCategory =
  | 'electronics'
  | 'audio'
  | 'accessories'
  | 'bags'
  | 'drinkware'
  | 'keys_cards'
  | 'books_notes'
  | 'apparel'
  | 'other';

export type ReportStatus =
  | 'active'
  | 'investigating'
  | 'match_found'
  | 'verification_pending'
  | 'verified'
  | 'recovered'
  | 'flagged'
  | 'archived';

export type ConfidenceLevel = 'low' | 'medium' | 'high';

export type AgentName =
  | 'VisionDetective'
  | 'SemanticDetective'
  | 'ContextDetective'
  | 'MatchIntelligenceAgent'
  | 'OwnershipVerificationAgent'
  | 'NotificationAgent';

export type AgentRunStatus = 'queued' | 'running' | 'completed' | 'retrying' | 'failed';

export type ExecutionMode = 'local-deterministic' | 'gemini-multimodal' | 'demo-replay';

export type SignalPolarity = 'supporting' | 'conflicting' | 'missing';

export interface CampusZone {
  id: string;
  name: string;
  shortCode: string;
  x: number;
  y: number;
  adjacentZones: Array<{ zoneId: string; walkMinutes: number }>;
}

export interface ReportImageSummary {
  id: string;
  url: string;
  alt: string;
  dominantColors: string[];
  qualityScore: number;
  phash: string;
}

export interface PublicReportSummary {
  id: string;
  reportType: ReportType;
  title: string;
  category: ItemCategory;
  description: string;
  color: string;
  brand: string | null;
  model: string | null;
  distinguishingFeatures: string[];
  eventAt: string;
  campusZoneId: string;
  campusZoneName: string;
  locationRedacted: string;
  custodyStatus?: string;
  handoverPreference?: string;
  status: ReportStatus;
  images: ReportImageSummary[];
  hasPrivateClues: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface ScoreComponent {
  key: 'visual' | 'semantic' | 'category' | 'location' | 'brand' | 'time';
  label: string;
  baseWeight: number;
  effectiveWeight: number;
  score: number | null; // null when modality is missing
  status: 'present' | 'missing';
  rationale: string;
}

export interface EvidenceSignal {
  id: string;
  agent: AgentName;
  polarity: SignalPolarity;
  label: string;
  detail: string;
  weightImpact: string;
}

export interface CandidateMatchDetail {
  id: string;
  investigationId: string;
  lostReport: PublicReportSummary;
  foundReport: PublicReportSummary;
  overallMatchIndex: number; // 0-100 evidence-based index (not calibrated probability)
  confidenceLevel: ConfidenceLevel;
  scoreComponents: ScoreComponent[];
  supportingSignals: EvidenceSignal[];
  conflictingSignals: EvidenceSignal[];
  missingInformation: string[];
  recommendedAction: string;
  verificationStatus:
    | 'not_started'
    | 'pending'
    | 'in_progress'
    | 'pending_review'
    | 'verified'
    | 'rejected'
    | 'escalated'
    | 'expired';
  isDemo: boolean;
  updatedAt: string;
}

export interface AgentRunRecord {
  id: string;
  agentName: AgentName;
  roleTitle: string;
  status: AgentRunStatus;
  attempt: number;
  executionMode: ExecutionMode;
  durationMs: number;
  startedAt: string;
  completedAt: string | null;
  summary: string;
  inputsUsed: string[];
  structuredOutput: Record<string, unknown>;
  errorMessage?: string;
}

export interface InvestigationTimelineEvent {
  id: string;
  timestamp: string;
  agent: AgentName | 'Orchestrator';
  title: string;
  detail: string;
  confidenceAfter?: number;
  kind: 'info' | 'evidence' | 'warning' | 'retry' | 'success';
}

export interface InvestigationDossier {
  id: string;
  subjectReportId: string;
  subjectTitle: string;
  status: 'queued' | 'running' | 'completed' | 'needs_verification' | 'error';
  executionMode: ExecutionMode;
  startedAt: string;
  completedAt: string | null;
  totalDurationMs: number;
  agentRuns: AgentRunRecord[];
  timeline: InvestigationTimelineEvent[];
  unresolvedQuestions: string[];
  candidateMatches: CandidateMatchDetail[];
  finalSummary: string;
  isDemo: boolean;
}

export type NotificationType =
  | 'potential_match'
  | 'verification_required'
  | 'verification_completed'
  | 'verification_rejected'
  | 'verification_expired'
  | 'handover_scheduled'
  | 'handover_cancelled'
  | 'recovery_confirmed'
  | 'dispute_filed'
  | 'report_updated';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  linkPath: string;
  isRead: boolean;
  relatedReportId?: string | null;
  relatedInvestigationId?: string | null;
  createdAt: string;
  isDemo: boolean;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  hintCategory: string;
  expectedKeywordsDemo: string[]; // Used strictly inside demo frontend verifier; server uses hashed clues in Phase 3+
}

export interface VerificationAttempt {
  attemptNumber: number;
  submittedAt: string;
  passed: boolean;
  evaluatorNotes: string;
  answersPreview: Record<string, string>;
}

export interface VerificationSession {
  id: string;
  candidateMatchId: string;
  itemTitle: string;
  status: 'pending' | 'in_progress' | 'pending_review' | 'verified' | 'rejected' | 'escalated' | 'expired';
  attemptCount: number;
  maxAttempts: number;
  highValueRequiresModerator: boolean;
  questions: VerificationQuestion[];
  attempts: VerificationAttempt[];
  escalationReason?: string;
}

export interface ApiVerificationAttempt {
  attemptNumber: number;
  passed: boolean;
  evaluatorNotes: string;
  submittedAt: string;
}

export interface ApiVerificationQuestion {
  id: string;
  prompt: string;
  hintCategory: string;
}

export interface ApiVerificationSession {
  id: string;
  lostReportId: string;
  foundReportId: string;
  claimantId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  itemTitle: string;
  status: 'pending' | 'in_progress' | 'pending_review' | 'verified' | 'rejected' | 'escalated' | 'expired';
  attemptCount: number;
  maxAttempts: number;
  escalationReason?: string;
  submissionNote?: string | null;
  reviewedByName?: string | null;
  reviewedById?: string | null;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  expiresAt: string;
  questions: ApiVerificationQuestion[];
  attempts: ApiVerificationAttempt[];
  createdAt: string;
  updatedAt: string;
}

export type HandoverStatus =
  | 'awaiting_verification'
  | 'requested'
  | 'scheduled'
  | 'awaiting_confirmation'
  | 'completed'
  | 'cancelled'
  | 'disputed';

export interface HandoverHistoryEvent {
  id: string;
  handoverId: string;
  actorName: string;
  actorRole: UserRole | 'system';
  eventType: string;
  fromStatus: string | null;
  toStatus: string;
  detail: string;
  createdAt: string;
}

export interface ApiHandoverRecord {
  id: string;
  verificationSessionId: string;
  verificationStatus: ApiVerificationSession['status'];
  lostReportId: string;
  foundReportId: string;
  ownerId: string;
  finderId: string;
  itemTitle: string;
  campusSafeSpot: string;
  scheduledWindow: string;
  proposedNotes?: string | null;
  status: HandoverStatus;
  ownerConfirmed: boolean;
  finderConfirmed: boolean;
  myConsentGiven: boolean;
  mutualContactConsent: boolean;
  counterpartyEmail: string | null;
  disputeReason?: string;
  cancellationReason?: string | null;
  history: HandoverHistoryEvent[];
  updatedAt: string;
}

export interface HandoverRecord {
  id: string;
  candidateMatchId: string;
  verificationSessionId: string;
  itemTitle: string;
  campusSafeSpot: string;
  scheduledWindow: string;
  status: 'awaiting_verification' | 'scheduled' | 'completed' | 'disputed';
  ownerConfirmed: boolean;
  finderConfirmed: boolean;
  contactConsentGiven: boolean;
  disputeNote?: string;
  updatedAt: string;
}

export interface ModerationCase {
  id: string;
  targetType: 'report' | 'verification' | 'handover';
  targetId: string;
  title: string;
  reason: string;
  severity: 'low' | 'medium' | 'high';
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  resolutionNotes?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  resourceType: string;
  resourceId: string;
  detail: string;
  createdAt: string;
}

export interface DemoUserSession {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  campusId: string;
  isSimulatedSession: true;
}

// Phase 4 & Phase 5: Hybrid Matching, Orchestration State Machine & Evidence Graph
export type ProcessingMode = 'deterministic-local' | 'gemini-hybrid';

export type InvestigationState =
  | 'queued'
  | 'validating'
  | 'analyzing'
  | 'retrieving_candidates'
  | 'ranking'
  | 'assembling_evidence'
  | 'completed'
  | 'completed_with_warnings'
  | 'failed'
  | 'cancelled';

export type OrchestrationStageKey =
  | 'request_received'
  | 'input_validation'
  | 'visual_analysis'
  | 'description_analysis'
  | 'context_analysis'
  | 'candidate_retrieval'
  | 'match_ranking'
  | 'evidence_assembly'
  | 'result_persistence'
  | 'investigation_completion';

export interface InvestigationStageRecord {
  id: string;
  stageOrder: number;
  stageKey: OrchestrationStageKey;
  stageName: string;
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'warning' | 'failed' | 'cancelled';
  processingMode: ProcessingMode;
  attemptNumber: number;
  durationMs: number;
  summary: string;
  output: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface InvestigationRetryRecord {
  id: string;
  stageKey: string;
  attemptNumber: number;
  delayMs: number;
  errorCode: string;
  errorMessage: string;
  createdAt: string;
}

export interface ExplainableCandidateMatch {
  id: string;
  investigationId: string;
  lostReport: PublicReportSummary;
  foundReport: PublicReportSummary;
  rankingScore: number; // Composite weighted score (0-100), not a calibrated probability
  confidenceLevel: ConfidenceLevel;
  scoreComponents: ScoreComponent[];
  matchingAttributes: string[];
  supportingSignals: EvidenceSignal[];
  conflictingSignals: EvidenceSignal[];
  missingEvidence: string[];
  whyRankedHigh: string;
  needsHumanVerification: string;
  recommendedAction: string;
  verificationStatus:
    | 'not_started'
    | 'pending'
    | 'in_progress'
    | 'pending_review'
    | 'verified'
    | 'rejected'
    | 'escalated'
    | 'expired';
  processingMode: ProcessingMode;
  isDemo: boolean;
  updatedAt: string;
}

export interface EvidenceGraphNode {
  id: string;
  kind: 'lost_report' | 'found_report' | 'attribute' | 'context' | 'match' | 'verification';
  label: string;
  sublabel?: string;
  polarity?: 'supporting' | 'conflicting' | 'neutral';
}

export interface EvidenceGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  polarity: 'supporting' | 'conflicting' | 'neutral';
}

export interface EvidenceGraphData {
  nodes: EvidenceGraphNode[];
  edges: EvidenceGraphEdge[];
}

export interface InvestigationTimelineItem {
  id: string;
  timestamp: string;
  actor: string;
  title: string;
  detail: string;
  kind: 'intake' | 'analysis' | 'match' | 'verification' | 'recovery';
}

export interface RealInvestigationDetail {
  id: string;
  subjectReportId: string;
  subjectTitle: string;
  subjectType: ReportType;
  state: InvestigationState;
  status: 'completed' | 'needs_verification' | 'error' | InvestigationState;
  currentStage: OrchestrationStageKey | string;
  idempotencyKey?: string | null;
  processingMode: ProcessingMode;
  retryCount: number;
  maxRetries: number;
  cancelRequested: boolean;
  warnings: string[];
  errorCode?: string | null;
  errorMessage?: string | null;
  totalDurationMs: number;
  summary: string;
  unresolvedQuestions: string[];
  stages: InvestigationStageRecord[];
  retryHistory: InvestigationRetryRecord[];
  candidateMatches: ExplainableCandidateMatch[];
  evidenceGraph: EvidenceGraphData;
  timeline: InvestigationTimelineItem[];
  isDemo: boolean;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
}


