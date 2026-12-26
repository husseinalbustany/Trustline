import { CircleCheck } from 'lucide-react-native';
import { View } from 'react-native';
import type { HospitalLook } from '../api/types';
import { useApp } from '../state/app';
import { makeTheme } from '../theme';
import { Press, Row, Txt } from './base';

export const looks = ['calm', 'bright', 'night'] as const satisfies readonly HospitalLook[];

/** The three looks as small pictures of the app in each, so that a choice is seen before it is made. */
export function ThemePicker() {
  const { t, theme, settings, hospitalLook, chooseLook, rtl } = useApp();
  return (
    <View accessibilityRole="radiogroup" style={{ gap: 12 }}>
      {looks.map((look) => {
        const on = theme.look === look;
        const own = look === hospitalLook;
        const dark = settings.theme === 'system' && look === 'night' ? true : settings.theme === 'system' && theme.look === 'night' ? false : theme.dark;
        return (
          <Press
            key={look}
            role="radio"
            checked={on}
            label={[t(`look_${look}`), own ? t('hospitalTheme') : ''].filter(Boolean).join('. ')}
            onPress={() => chooseLook(look)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 16, padding: 12, backgroundColor: theme.c.panel, borderRadius: theme.radius.panel, borderWidth: 2, borderColor: on ? theme.c.accent : theme.c.line }}
          >
            <Picture look={look} dark={dark} arabic={rtl} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt weight={600}>{t(`look_${look}`)}</Txt>
              {own && (
                <Txt size="meta" color="muted">
                  {t('hospitalTheme')}
                </Txt>
              )}
            </View>
            {on && <CircleCheck size={24} color={theme.c.accentText} strokeWidth={2.2} />}
          </Press>
        );
      })}
    </View>
  );
}

/** A phone's worth of the app, in one look's own colours and corners. */
function Picture({ look, dark, arabic }: { look: HospitalLook; dark: boolean; arabic: boolean }) {
  const { c, radius } = makeTheme(look, dark, arabic);
  const bar = (width: number, color: string, height = 4) => <View style={{ width, height, borderRadius: height / 2, backgroundColor: color }} />;
  return (
    <View style={{ width: 92, height: 116, borderRadius: 14, overflow: 'hidden', backgroundColor: c.canvas, borderWidth: 1, borderColor: c.line }}>
      <Row gap={7} style={{ height: 36, paddingHorizontal: 9, backgroundColor: c.deck }}>
        <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: c.thread }} />
        <View style={{ gap: 4 }}>
          {bar(36, c.deckFg, 5)}
          {bar(24, c.deckMuted)}
        </View>
      </Row>
      <View style={{ flex: 1, padding: 8, gap: 6 }}>
        {[c.accent, c.warn].map((color) => (
          <Row key={color} gap={6} style={{ height: 19, paddingHorizontal: 6, borderRadius: radius.control / 2.4, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
            {bar(34, c.subtle)}
          </Row>
        ))}
        <View style={{ height: 13, borderRadius: radius.control / 2.4, backgroundColor: c.accent }} />
      </View>
    </View>
  );
}
