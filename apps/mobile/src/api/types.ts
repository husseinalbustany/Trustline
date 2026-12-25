/** The server's answers, as the web app already describes them. Types only: no web code runs here. */
export type { Session, OrgUnit, HospitalLook } from '../../../web/src/lib/identity';
export type { Waiting } from '../../../web/src/lib/waiting';
export type { Incident, IncidentList, IncidentListItem, IncidentCategory, IncidentSummary, IncidentEvent, HarmLevel, IncidentType, StatusMove, ReportSent, AssignableUser } from '../../../web/src/lib/incidents';
export type { Notification, NotificationList } from '../../../web/src/lib/notifications';
export type { ActionList, ActionListItem, ActionDetail } from '../../../web/src/lib/actions';
export type { ApprovalItem, DocumentList, DocumentListItem, DocumentVersion, PolicyDocument, PolicySummary } from '../../../web/src/lib/policies';
export type { Assignment, Attempt, AttemptResult, Course, QuizState, TrainingSession, SessionInList } from '../../../web/src/lib/training';
export type { CalendarAnswer, CalendarItem, CalendarKind } from '../../../web/src/lib/calendar';
export type { Measure, MeasureSeries } from '../../../web/src/lib/reports';
export type { Attachment, AttachmentList } from '../../../web/src/lib/attachments';
export type { Localized } from '../../../web/src/lib/localized';
import type { Localized } from '../../../web/src/lib/localized';
import type { Band, Rating, Standing } from '../../../web/src/lib/risks';

export type HeatMap = {
  matrix: {
    likelihood: { level: number; label: Localized }[];
    impact: { level: number; label: Localized }[];
    bands: { code: Band; name: Localized }[];
  };
  cells: { likelihood: number; impact: number; band: Band; count: number }[];
  total: number;
  unrated: number;
};
export type RiskRow = {
  id: string;
  reference: string;
  title: Localized;
  orgUnitId: string | null;
  ownerId: string;
  status: string;
  current: Rating | null;
  standing: Standing | null;
  nextReviewOn: string | null;
};
export type RiskRegister = { items: RiskRow[]; total: number; people: Record<string, Localized>; units: Record<string, Localized> };
export type RiskPage = RiskRow & {
  inherent: Rating | null;
  target: Rating | null;
  cause: Localized | null;
  event: Localized | null;
  consequence: Localized | null;
  controls: { id: string; description: Localized; active?: boolean }[];
  actions: { id: string; reference: string; title: Localized; dueOn: string; status: string; overdue: boolean }[];
  people: Record<string, Localized>;
  units: Record<string, Localized>;
};
export type BreakdownBy = 'month' | 'type' | 'harm' | 'category' | 'unit';
export type Breakdown = {
  from: string;
  to: string;
  by: BreakdownBy;
  total: number;
  currentMonth: string;
  asOf: string;
  rows: { key: string; count: number; share: number | null; partial?: boolean; name?: Localized }[];
};
export type TrainingCompliance = {
  measure: { value: number | null; target: number; met: boolean | null };
  total: { counted: number; compliant: number; expired: number; overdue: number; expiring: number; share: number | null };
  rows: { key: string | null; counted: number; compliant: number; share: number | null }[];
  names: Record<string, Localized>;
};
