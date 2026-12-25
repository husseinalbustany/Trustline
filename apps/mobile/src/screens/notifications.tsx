import { Bell, BookOpenCheck, FileText, GraduationCap, ListChecks, ShieldAlert, TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';
import type { Notification, NotificationList } from '../api/types';
import { agoText } from '../lib/format';
import { useOpen, type Target } from '../nav';
import { useApp, useData } from '../state/app';
import type { WordKey } from '../words';
import { Button, Press, Row, Txt, type IconType } from '../ui/base';
import { Empty, Pending, Screen } from '../ui/screen';

const words: Record<string, WordKey> = {
  incident_reported: 'n_incident_reported',
  incident_assigned: 'n_incident_assigned',
  incident_handed_over: 'n_incident_handed_over',
  sentinel_flagged: 'n_sentinel_flagged',
  comment_added: 'n_comment_added',
  status_changed: 'n_status_changed',
  sign_off_requested: 'n_sign_off_requested',
  sign_off_decided: 'n_sign_off_decided',
  due_soon: 'n_due_soon',
  overdue: 'n_overdue',
  acknowledgement_assigned: 'n_acknowledgement',
  acknowledgement_due: 'n_acknowledgement',
  acknowledgement_overdue: 'n_acknowledgement',
  document_step_assigned: 'n_document_step',
  document_step_overdue: 'n_document_step',
  review_approval_requested: 'n_document_step',
  training_session_invited: 'n_session',
  training_session_changed: 'n_session',
  training_session_tomorrow: 'n_session',
};
type Look = { word: WordKey; ref: string; icon: IconType; go: Target | null };

/** What to say of it, and where it leads; a kind newer than this app is said in general words. */
export function lookOf(n: Notification & { trainingAssignment?: { courseId?: string } | null }, name: (x: Notification['document'] extends infer D ? (D extends { title: infer L } ? L : never) : never) => string): Look {
  const word = words[n.kind];
  if (n.incident) return { word: word ?? 'n_status_changed', ref: n.incident.reference, icon: TriangleAlert, go: n.incident.canOpen ? { name: 'Incident', params: { id: n.incident.id } } : null };
  if (n.document) return { word: word ?? 'n_document', ref: n.document.title ? name(n.document.title) : n.document.number, icon: word === 'n_acknowledgement' ? BookOpenCheck : FileText, go: n.document.canOpen ? { name: 'Document', params: { id: n.document.id } } : null };
  if (n.action) return { word: 'n_action', ref: n.action.reference, icon: ListChecks, go: n.action.canOpen ? { name: 'Action', params: { id: n.action.id } } : null };
  if (n.risk) return { word: 'n_risk', ref: n.risk.reference, icon: ShieldAlert, go: n.risk.canOpen ? { name: 'Risk', params: { id: n.risk.id } } : null };
  if (n.trainingSession) return { word: 'n_session', ref: name(n.data?.name ?? null) || n.data?.reference || '', icon: GraduationCap, go: { name: 'Session', params: { id: n.trainingSession.id } } };
  if (n.kind.startsWith('training_')) return { word: 'n_training', ref: name(n.data?.name ?? null) || n.data?.code || '', icon: GraduationCap, go: { name: 'Library', params: { tab: 'training' } } };
  return { word: 'n_other', ref: '', icon: Bell, go: null };
}

export function Notifications() {
  const { t, theme, name, lang, send, sayError } = useApp();
  const open = useOpen();
  const list = useData<NotificationList>('/notifications');
  const items = list.data?.items ?? [];
  const unread = items.some((n) => !n.readAt);
  return (
    <Screen back title={t('notifications')} refresh={list.reload}>
      {!list.data ? (
        <Pending of={list} rows={6} height={64} />
      ) : !items.length ? (
        <Empty icon={Bell} title={t('noNotifications')} help={t('noNotificationsHelp')} />
      ) : (
        <View style={{ gap: 14 }}>
          {unread && <Button small kind="secondary" title={t('markAll')} onPress={() => void send('/notifications/read-all', { method: 'POST' }).catch(sayError)} style={{ alignSelf: 'flex-start' }} />}
          <View style={{ backgroundColor: theme.c.panel, borderRadius: theme.radius.panel, overflow: 'hidden', borderWidth: 1, borderColor: theme.c.line }}>
            {items.map((n, i) => {
              const look = lookOf(n, name);
              return (
                <Press
                  key={n.id}
                  onPress={() => {
                    if (!n.readAt) void send(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
                    if (look.go) open(look.go);
                  }}
                  label={`${t(look.word, { ref: look.ref })} ${agoText(n.createdAt, lang)}`}
                  style={{ flexDirection: 'row', gap: 13, paddingHorizontal: 15, paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderColor: theme.c.line, backgroundColor: n.readAt ? 'transparent' : theme.c.accentSoft }}
                >
                  <look.icon size={22} color={n.readAt ? theme.c.muted : theme.c.accentText} strokeWidth={1.9} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt size="label" weight={n.readAt ? 400 : 600}>
                      {t(look.word, { ref: look.ref })}
                    </Txt>
                    <Txt size="meta" color="muted">
                      {agoText(n.createdAt, lang)}
                    </Txt>
                  </View>
                  {!n.readAt && (
                    <Row>
                      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: theme.c.accent }} />
                    </Row>
                  )}
                </Press>
              );
            })}
          </View>
        </View>
      )}
    </Screen>
  );
}
