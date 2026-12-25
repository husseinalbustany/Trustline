import { ListChecks, LogOut, Send, Undo2 } from 'lucide-react-native';
import { useRef, type ComponentType, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/app';
import { bandColors, toneColors, type Band, type ColorToken, type Tone, type Weight } from '../theme';
import { device } from '../native/device';
import { isStill } from './motion';

export type IconType = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

const sizes = {
  hero: [40, 46, 700],
  display: [30, 37, 700],
  title: [23, 30, 700],
  section: [18, 25, 600],
  body: [16, 24, 400],
  label: [15, 21, 500],
  meta: [13.5, 19, 400],
  micro: [12.5, 17, 600],
} as const;
export type TextSize = keyof typeof sizes;

/** Icons that point along the line of text turn with it in Arabic, as on the web. */
const turning = new Set<unknown>([Send, Undo2, LogOut, ListChecks]);
export function Glyph({ icon: Icon, ...props }: { icon: IconType; size: number; color: string; strokeWidth?: number }) {
  const { rtl } = useApp();
  return rtl && turning.has(Icon) ? (
    <View style={{ transform: [{ scaleX: -1 }] }}>
      <Icon {...props} />
    </View>
  ) : (
    <Icon {...props} />
  );
}

/** All text goes through here: the look's face, the person's size, and Arabic's taller lines. */
export function Txt({ size = 'body', color = 'foreground', weight, center, lines, style, children, header, tabular, live }: {
  size?: TextSize;
  color?: ColorToken | (string & {});
  weight?: Weight;
  center?: boolean;
  lines?: number;
  style?: StyleProp<TextStyle>;
  children?: ReactNode;
  header?: boolean;
  tabular?: boolean;
  live?: boolean;
}) {
  const { theme, scale, rtl } = useApp();
  const [fontSize, lineHeight, normal] = sizes[size];
  // Small sizes grow a little in Arabic, whose letters are finer (ui-refresh, 3.3).
  const grown = (fontSize + (rtl && fontSize < 15 ? 1 : 0)) * scale;
  return (
    <Text
      accessibilityRole={header ? 'header' : undefined}
      accessibilityLiveRegion={live ? 'polite' : undefined}
      numberOfLines={lines}
      maxFontSizeMultiplier={1.6}
      style={[
        {
          fontFamily: theme.face[weight ?? normal],
          fontSize: grown,
          lineHeight: Math.round(lineHeight * scale * (rtl ? 1.12 : 1)),
          color: (theme.c as Record<string, string>)[color] ?? color,
        },
        center && { textAlign: 'center' },
        tabular && { fontVariant: ['tabular-nums'] },
        style,
      ]}
    >
      {/* A line that opens with a reference in Latin letters is still Arabic. */}
      {rtl && typeof children === 'string' && /^[A-Za-z0-9]/.test(children) && /[\u0600-\u06ff]/.test(children) ? `\u200f${children}` : children}
    </Text>
  );
}

/** Anything that can be pressed: it gives a little, and is at least 44 points tall when it stands alone. */
export function Press({ onPress, children, style, label, role = 'button', selected, checked, disabled, hint }: {
  onPress?: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  label?: string;
  hint?: string;
  role?: 'button' | 'link' | 'tab' | 'radio' | 'checkbox' | 'switch';
  selected?: boolean;
  checked?: boolean;
  disabled?: boolean;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (v: number) => isStill() || Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 50, bounciness: 0 }).start();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled, ...(selected !== undefined && { selected }), ...(checked !== undefined && { checked }) }}
      disabled={disabled}
      onPressIn={() => to(0.97)}
      onPressOut={() => to(1)}
      onPress={() => {
        device.feel('tap');
        onPress?.();
      }}
      hitSlop={4}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

export function Button({ title, onPress, kind = 'primary', icon: Icon, busy, disabled, style, small }: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'deck' | 'deckQuiet';
  icon?: IconType;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
}) {
  const { theme } = useApp();
  const { c } = theme;
  const look = {
    primary: { bg: c.accent, fg: c.accentFg, edge: c.accent },
    secondary: { bg: c.panel, fg: c.foreground, edge: c.lineStrong },
    quiet: { bg: 'transparent', fg: c.accentText, edge: 'transparent' },
    danger: { bg: c.danger, fg: theme.dark ? c.criticalFg : '#ffffff', edge: c.danger },
    deck: { bg: c.thread, fg: '#06201f', edge: c.thread },
    deckQuiet: { bg: c.deckLift, fg: c.deckFg, edge: c.deckLift },
  }[kind];
  return (
    <Press
      onPress={onPress}
      disabled={disabled || busy}
      label={title}
      style={[
        {
          minHeight: small ? 40 : 52,
          borderRadius: theme.radius.control,
          backgroundColor: look.bg,
          borderWidth: 1,
          borderColor: look.edge,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingHorizontal: small ? 14 : 18,
          paddingVertical: small ? 7 : 12,
          opacity: disabled ? 0.45 : 1,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={look.fg} /> : Icon ? <Glyph icon={Icon} size={small ? 17 : 20} color={look.fg} strokeWidth={2.2} /> : null}
      <Txt size={small ? 'label' : 'body'} weight={600} color={look.fg} style={{ flexShrink: 1 }} center>
        {title}
      </Txt>
    </Press>
  );
}

export function IconButton({ icon: Icon, label, onPress, color, bg, size = 44, badge }: {
  icon: IconType;
  label: string;
  onPress: () => void;
  color?: string;
  bg?: string;
  size?: number;
  badge?: number;
}) {
  const { theme, lang } = useApp();
  return (
    <Press onPress={onPress} label={badge ? `${label}, ${badge}` : label} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: bg }}>
      <Glyph icon={Icon} size={22} color={color ?? theme.c.foreground} strokeWidth={2} />
      {!!badge && (
        <View style={{ position: 'absolute', top: 3, end: 1, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: theme.c.thread, alignItems: 'center', justifyContent: 'center' }}>
          <Txt size="micro" color="#06201f" style={{ fontSize: 11, lineHeight: 14 }} key={lang}>
            {badge > 99 ? '99+' : badge}
          </Txt>
        </View>
      )}
    </Press>
  );
}

export function Card({ children, style, onPress, label, pad = 16 }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; label?: string; pad?: number }) {
  const { theme } = useApp();
  const box: ViewStyle = {
    backgroundColor: theme.c.panel,
    borderRadius: theme.radius.panel,
    padding: pad,
    borderWidth: 1,
    borderColor: theme.dark ? theme.c.line : 'transparent',
    ...(!theme.dark && { boxShadow: '0px 1px 2px rgba(16, 24, 32, 0.06), 0px 6px 18px rgba(16, 24, 32, 0.05)' }),
  };
  if (onPress) return <Press onPress={onPress} label={label} style={[box, style]}>{children}</Press>;
  return <View style={[box, style]}>{children}</View>;
}

/** A state: a colour, a fixed shape and a word, never colour alone. */
export function Pill({ tone, children, icon: Icon, band }: { tone?: Tone; band?: Band; children: ReactNode; icon?: IconType }) {
  const { theme } = useApp();
  const { fg, bg } = band ? bandColors(theme, band) : toneColors(theme, tone ?? 'neutral');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: bg, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'flex-start', flexShrink: 1 }}>
      {Icon && <Icon size={13} color={fg} strokeWidth={2.6} />}
      <Txt size="micro" color={fg} lines={1} style={{ flexShrink: 1 }}>
        {children}
      </Txt>
    </View>
  );
}

export function Chips<V extends string>({ options, value, onChange, label }: { options: { value: V; label: string; count?: number }[]; value: V; onChange: (v: V) => void; label: string }) {
  const { theme } = useApp();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={label} style={{ flexGrow: 0, marginHorizontal: -16 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Press key={o.value} role="tab" selected={on} onPress={() => onChange(o.value)} style={{ minHeight: 40, justifyContent: 'center', borderRadius: 99, paddingHorizontal: 15, backgroundColor: on ? theme.c.accent : theme.c.panel, borderWidth: 1, borderColor: on ? theme.c.accent : theme.c.line }}>
            <Txt size="label" color={on ? 'accentFg' : 'foreground'}>
              {o.label}
              {o.count ? `  ${o.count}` : ''}
            </Txt>
          </Press>
        );
      })}
    </ScrollView>
  );
}

export function Segments<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  const { theme } = useApp();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: theme.c.sunken, borderRadius: theme.radius.control, padding: 4, gap: 4 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <View key={o.value} style={{ flex: 1 }}>
            <Press role="tab" selected={on} onPress={() => onChange(o.value)} style={{ minHeight: 40, borderRadius: theme.radius.control - 3, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, backgroundColor: on ? theme.c.raised : 'transparent', ...(on && !theme.dark && { boxShadow: '0px 1px 3px rgba(16, 24, 32, 0.14)' }) }}>
              <Txt size="label" weight={on ? 600 : 500} color={on ? 'foreground' : 'muted'} center lines={1}>
                {o.label}
              </Txt>
            </Press>
          </View>
        );
      })}
    </View>
  );
}

export function Field({ label, help, error, trailing, style, ...input }: TextInputProps & { label: string; help?: string; error?: string; trailing?: ReactNode }) {
  const { theme, scale, rtl } = useApp();
  return (
    <View style={{ gap: 6 }}>
      <Txt size="label" weight={600}>
        {label}
      </Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: theme.c.panel, borderWidth: 1.2, borderColor: error ? theme.c.danger : theme.c.lineStrong, borderRadius: theme.radius.control }}>
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={help}
          placeholderTextColor={theme.c.subtle}
          maxFontSizeMultiplier={1.6}
          {...input}
          style={[
            { flex: 1, minWidth: 0, minHeight: 50, paddingHorizontal: 14, paddingVertical: 12, fontFamily: theme.face[400], fontSize: 16 * scale, color: theme.c.foreground },
            // iOS follows the first letter typed; an empty Arabic field must still start at the right.
            rtl && { writingDirection: 'rtl', textAlign: 'right' },
            input.multiline && { minHeight: 120, textAlignVertical: 'top', lineHeight: 24 * scale },
            style,
          ]}
        />
        {trailing}
      </View>
      {(error || help) && (
        <Txt size="meta" color={error ? 'danger' : 'muted'} live={!!error}>
          {error || help}
        </Txt>
      )}
    </View>
  );
}

export function Avatar({ text, size = 40, bg, fg }: { text: string; size?: number; bg?: string; fg?: string }) {
  const { theme } = useApp();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg ?? theme.c.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Txt weight={600} color={fg ?? theme.c.accentText} style={{ fontSize: size * 0.36, lineHeight: size * 0.5 }}>
        {text}
      </Txt>
    </View>
  );
}

export const Row = ({ children, gap = 8, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>
);

export const Section = ({ title, action, onAction, children }: { title: string; action?: string; onAction?: () => void; children: ReactNode }) => (
  <View style={{ gap: 12 }}>
    <Row style={{ justifyContent: 'space-between', minHeight: 28 }}>
      <Txt size="section" header style={{ flexShrink: 1 }}>
        {title}
      </Txt>
      {action && onAction && (
        <Press role="link" onPress={onAction} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>
          <Txt size="label" weight={600} color="accentText">
            {action}
          </Txt>
        </Press>
      )}
    </Row>
    {children}
  </View>
);

/** The space under a screen's last thing, clear of the phone's edge and of a bar over it. */
export const useBottom = (extra = 0) => Math.max(useSafeAreaInsets().bottom, 12) + extra;
