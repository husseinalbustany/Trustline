import type { Localized } from "./localized";

/** Training (docs/specs/training.md), steps 1 to 3: as `/api/v1/training` answers. */

export type JobRole = { id: string; code: string; name: Localized; active: boolean; revision: number };
export type PersonJobRole = { id: string; code: string; name: Localized; active: boolean; since: string };

export const deliveries = ["classroom", "on_the_job", "online", "blended"] as const;
export type Delivery = (typeof deliveries)[number];

export type TrainingSettings = {
  defaultDueDays: number;
  renewBeforeDays: number;
  escalateAfterDays: number;
  complianceTarget: number;
  revision: number;
};

export type CourseVersion = {
  id: string;
  version: number;
  status: string;
  name: Localized;
  content: { heading: Localized | null; text: Localized }[];
  links: { url: string; label: Localized }[];
  changeSummary: Localized | null;
  retrainingNeeded: boolean;
  contentHash: string | null;
  signatureId: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
};

export type Course = {
  id: string;
  code: string;
  name: Localized;
  description: Localized | null;
  delivery: Delivery;
  ownerId: string;
  ownerUnitId: string;
  durationMinutes: number;
  renewalMonths: number | null;
  renewBeforeDays: number | null;
  retrainWithinDays: number | null;
  locales: string[];
  references: string[];
  active: boolean;
  revision: number;
  manages: boolean;
  publishedVersion?: number | null;
  published?: CourseVersion | null;
  draft?: CourseVersion | null;
  versions?: Pick<CourseVersion, "id" | "version" | "status" | "publishedAt" | "publishedBy">[];
  documents?: { id: string; restricted: boolean; number: string | null; title: Localized | null }[];
  people?: Record<string, { name: Localized }>;
  moves?: ("edit" | "edit_draft" | "publish")[];
};

export type Requirement = {
  id: string;
  courseId: string;
  orgUnitId: string;
  jobRoleId: string | null;
  kind: "mandatory" | "recommended";
  dueDays: number | null;
  endedAt?: string | null;
  revision: number;
  course: { code: string; name: Localized };
  openAssignments: number;
  manages: boolean;
};

export type AssignmentState = "due" | "overdue" | "expired" | "completed" | "withdrawn";

export type Assignment = {
  id: string;
  userId: string;
  courseId: string;
  status: string;
  state: AssignmentState;
  reasons: string[];
  requirementId: string | null;
  dueOn: string;
  originalDueOn: string;
  assignedAt: string;
  assignedBy: string | null;
  completedAt: string | null;
  withdrawnAt: string | null;
  withdrawnWhy: string | null;
  revision: number;
  person: { id: string; name: Localized; orgUnitId: string | null };
  course: { id: string; code: string; name: Localized; delivery: Delivery };
  moves?: ("change_due" | "withdraw")[];
  events?: { id: string; kind: string; actorId: string | null; occurredAt: string }[];
};

export const coursePath = (lang: string, id: string) => `/${lang}/training/courses/${id}`;

/** A training record (step 4): as `/api/v1/training/records` answers. */
export type TrainingRecord = {
  id: string;
  userId: string;
  courseId: string;
  versionId: string;
  how: string;
  completedOn: string;
  expiresOn: string | null;
  certificateNumber: string;
  externalIssuer: string | null;
  externalNumber: string | null;
  createdAt: string;
  course: { code: string; name: Localized };
  version: number;
  voided: boolean;
  counts: boolean;
};

/** Where a record stands: what the reader is told about it. */
export const recordStanding = (r: TrainingRecord, today: string) =>
  r.voided ? "voided" : r.counts ? "valid" : r.expiresOn && r.expiresOn < today ? "expired" : "superseded";

/** A training session (sessions and signed attendance): as `/api/v1/training/sessions` answers. */
export type SessionStatus = "planned" | "signing" | "held" | "cancelled";
export type SessionPersonState = "invited" | "attended" | "absent" | "excused" | "not_yet";
export type SessionMove =
  | "edit"
  | "people"
  | "cancel"
  | "open_signing"
  | "qr"
  | "sign_for_attendee"
  | "strike"
  | "paper"
  | "states"
  | "sign_off"
  | "sign";

export type TrainingSession = {
  id: string;
  reference: string;
  courseId: string;
  versionId: string;
  orgUnitId: string;
  startsAt: string;
  endsAt: string;
  place: Localized;
  locale: string;
  capacity: number | null;
  walkIns: boolean;
  status: SessionStatus;
  signingOpenedAt: string | null;
  signedOffAt: string | null;
  signedOffBy?: string | null;
  cancelledAt: string | null;
  revision: number;
  course: { id: string; code: string; name: Localized; version: number; delivery: Delivery };
  trainers: { id: string; name: Localized }[];
  manages: boolean;
  isTrainer: boolean;
  me: null | { state: SessionPersonState; attendance: null | { id: string; how: string; signedAt: string } };
  list:
    | null
    | {
        userId: string;
        name: Localized;
        state: SessionPersonState;
        attendanceId: string | null;
        how: string | null;
        signedAt: string | null;
        struck: boolean;
        /** The sheet's reference, for attendance entered from paper (when the API sends it). */
        paperReference?: string | null;
        /** Why the attendance was struck out (when the API sends it). */
        strikeReason?: string | null;
      }[];
  moves: SessionMove[];
};

export type SessionInList = Omit<TrainingSession, "list" | "me" | "moves"> &
  Partial<Pick<TrainingSession, "me" | "moves">>;

export const sessionPath = (lang: string, id: string) => `/${lang}/training/sessions/${id}`;

/** Quizzes: as `/api/v1/training/courses/:id/quiz` answers. */
export type QuizKind = "single" | "multiple" | "true_false";
export type QuizQuestion = {
  id: string;
  position: number;
  kind: QuizKind;
  prompt: Localized;
  options: { key: string; label: Localized; correct: boolean }[];
  explanation: Localized | null;
};
export type Quiz = {
  id: string;
  versionId: string;
  version: number;
  passMark: number;
  questionsPerAttempt: number | null;
  maxAttempts: number;
  waitMinutes: number;
  timeLimitMinutes: number | null;
  questionCount: number;
  questions?: QuizQuestion[];
};
export type QuizState = {
  courseId: string;
  manages: boolean;
  published: Quiz | null;
  draft: Quiz | null;
  mine: null | {
    attempts: { id: string; number: number; startedAt: string; deadlineAt: string | null; submittedAt: string | null; score: number | null; passed: boolean | null }[];
    allowed: number;
    left: number;
    passed: boolean;
  };
};
export type Attempt = {
  id: string;
  number: number;
  locale: string;
  startedAt: string;
  deadlineAt: string | null;
  questions: { id: string; kind: QuizKind; prompt: Localized; options: { key: string; label: Localized }[] }[];
};
export type AttemptResult = {
  timeUp: boolean;
  attemptId: string;
  score: number;
  passed: boolean;
  passMark: number;
  wrong: string[];
  rightAnswers: null | Record<string, string[]>;
  records: string[];
};
