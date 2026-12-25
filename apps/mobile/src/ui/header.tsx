import { Bell } from 'lucide-react-native';
import { initials } from '../lib/format';
import { useGo } from '../nav';
import { useApp, useData } from '../state/app';
import { Avatar, IconButton, Press, Row } from './base';

/** On every tab, at the same place: what is new, and the person's own page. */
export function HeaderTools() {
  const { t, theme, name, session } = useApp();
  const go = useGo();
  const { data } = useData<{ unread: number }>('/notifications/count');
  return (
    <Row gap={6} style={{ paddingEnd: 8 }}>
      <IconButton icon={Bell} label={t('notifications')} color={theme.c.deckFg} badge={data?.unread} onPress={() => go.navigate('Notifications')} />
      <Press label={t('me')} onPress={() => go.navigate('Account')}>
        <Avatar size={36} text={initials(name(session!.user.name))} bg={theme.c.deckLift} fg={theme.c.deckFg} />
      </Press>
    </Row>
  );
}
