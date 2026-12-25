import type { NavigationProp, RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';

export type Routes = {
  Tabs: undefined;
  Today: undefined;
  Cases: { filter?: CaseFilter } | undefined;
  Library: { tab?: 'documents' | 'training' } | undefined;
  Figures: undefined;
  Dates: undefined;
  Calendar: undefined;
  Report: { again?: string } | undefined;
  Incident: { id: string };
  Document: { id: string };
  Approval: { id: string; versionId: string; kind: 'review' | 'approve' };
  Course: { id: string };
  Quiz: { id: string };
  Scan: undefined;
  Session: { id: string; code?: string };
  Actions: undefined;
  Action: { id: string };
  Risks: { likelihood?: number; impact?: number } | undefined;
  Risk: { id: string };
  Notifications: undefined;
  Account: undefined;
};
export type CaseFilter = 'all' | 'open' | 'mine' | 'assigned' | 'new' | 'serious' | 'overdue';

/** A screen with what it needs, as data: a row's or a notification's way to its record. */
export type Target = { [K in keyof Routes]: { name: K; params: Routes[K] } }[keyof Routes];

export const useGo = () => useNavigation<NavigationProp<Routes>>();
export const useOpen = () => {
  const go = useGo();
  return ({ name, params }: Target) => (go.navigate as (name: string, params?: object) => void)(name, params);
};
export const useParams = <K extends keyof Routes>() => useRoute<RouteProp<Routes, K>>().params as Routes[K];

/**
 * The app's screen for one of the web app's addresses, as the calendar and
 * notifications give them. Null for a page the phone has no screen for.
 */
export function screenFor(path: string): Target | null {
  const m = /^\/(incidents|policies|actions|risks|training\/sessions|training\/courses)\/([0-9a-f-]{8,})$/.exec(path);
  if (!m) return path === '/training' ? { name: 'Library', params: { tab: 'training' } } : null;
  const id = m[2];
  switch (m[1]) {
    case 'incidents':
      return { name: 'Incident', params: { id } };
    case 'policies':
      return { name: 'Document', params: { id } };
    case 'actions':
      return { name: 'Action', params: { id } };
    case 'risks':
      return { name: 'Risk', params: { id } };
    case 'training/sessions':
      return { name: 'Session', params: { id } };
    default:
      return { name: 'Course', params: { id } };
  }
}
