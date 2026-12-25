import { Check, ChevronDown, Search } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Switch, View } from 'react-native';
import { useApp } from '../state/app';
import { Field, Press, Row, Txt, type IconType } from './base';

/** One of a few, each a large row that says what it means. */
export function Choice<V extends string>({ label, options, value, onChange }: { label: string; options: { value: V; label: string; help?: string; icon?: IconType }[]; value: V | null; onChange: (v: V) => void }) {
  const { theme } = useApp();
  return (
    <View style={{ gap: 10 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Txt size="label" weight={600}>
        {label}
      </Txt>
      {options.map(({ icon: Icon, ...o }) => {
        const on = o.value === value;
        return (
          <Press key={o.value} role="radio" checked={on} label={`${o.label}. ${o.help ?? ''}`} onPress={() => onChange(o.value)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, borderRadius: theme.radius.panel, paddingHorizontal: 15, paddingVertical: 13, backgroundColor: on ? theme.c.accentSoft : theme.c.panel, borderWidth: on ? 2 : 1, margin: on ? 0 : 1, borderColor: on ? theme.c.accent : theme.c.line }}>
            {Icon && <Icon size={26} color={on ? theme.c.accentText : theme.c.muted} strokeWidth={1.9} />}
            <View style={{ flex: 1, gap: 1 }}>
              <Txt weight={600}>{o.label}</Txt>
              {o.help && (
                <Txt size="meta" color="muted">
                  {o.help}
                </Txt>
              )}
            </View>
            <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? theme.c.accent : theme.c.lineStrong, backgroundColor: on ? theme.c.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{on && <Check size={14} color={theme.c.accentFg} strokeWidth={3.4} />}</View>
          </Press>
        );
      })}
    </View>
  );
}

/** One of many: closed it shows the choice, open it lists them in place, with a search when they are many. */
export function Picker({ label, options, value, onChange, none, placeholder }: { label: string; options: { value: string; label: string }[]; value: string | null; onChange: (v: string | null) => void; none?: string; placeholder?: string }) {
  const { theme, t } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const chosen = options.find((o) => o.value === value)?.label ?? none ?? placeholder ?? '–';
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()));
  const row = (key: string | null, text: string) => (
    <Press key={key ?? 'none'} role="radio" checked={key === value} onPress={() => { onChange(key); setOpen(false); setQ(''); }} style={{ minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: 1, borderColor: theme.c.line }}>
      <Txt style={{ flex: 1 }} weight={key === value ? 600 : 400}>
        {text}
      </Txt>
      {key === value && <Check size={18} color={theme.c.accentText} strokeWidth={2.6} />}
    </Press>
  );
  return (
    <View style={{ gap: 6 }}>
      <Txt size="label" weight={600}>
        {label}
      </Txt>
      <View style={{ borderWidth: 1.2, borderColor: open ? theme.c.accent : theme.c.lineStrong, borderRadius: theme.radius.control, backgroundColor: theme.c.panel, overflow: 'hidden' }}>
        <Press label={`${label}: ${chosen}`} onPress={() => setOpen(!open)} style={{ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 }}>
          <Txt style={{ flex: 1 }} color={value === null && !none ? 'subtle' : 'foreground'}>
            {chosen}
          </Txt>
          <ChevronDown size={20} color={theme.c.muted} />
        </Press>
        {open && (
          <>
            {options.length > 8 && (
              <View style={{ padding: 10 }}>
                <Field label={t('search')} value={q} onChangeText={setQ} trailing={<View style={{ paddingEnd: 12 }}><Search size={18} color={theme.c.muted} /></View>} />
              </View>
            )}
            {none && !q && row(null, none)}
            {shown.map((o) => row(o.value, o.label))}
          </>
        )}
      </View>
    </View>
  );
}

export function Toggle({ label, help, value, onChange }: { label: string; help?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { theme } = useApp();
  return (
    <Row gap={14} style={{ minHeight: 48 }}>
      <View style={{ flex: 1, gap: 1 }}>
        <Txt weight={500}>{label}</Txt>
        {help && (
          <Txt size="meta" color="muted">
            {help}
          </Txt>
        )}
      </View>
      <Switch accessibilityLabel={label} accessibilityHint={help} value={value} onValueChange={onChange} trackColor={{ true: theme.c.accent, false: theme.c.lineStrong }} thumbColor={theme.dark && value ? theme.c.accentFg : '#ffffff'} ios_backgroundColor={theme.c.lineStrong} {...({ activeThumbColor: theme.dark ? theme.c.accentFg : '#ffffff' } as object)} />
    </Row>
  );
}

/** Facts one under another: what it is, then what it says. */
export function Facts({ rows }: { rows: ([label: string, value: ReactNode] | null)[] }) {
  const { theme } = useApp();
  return (
    <View>
      {rows
        .filter((r): r is [string, ReactNode] => !!r)
        .map(([label, value], n) => (
          <View key={label} style={{ gap: 2, paddingTop: n ? 12 : 0, paddingBottom: 12, borderTopWidth: n ? 1 : 0, borderColor: theme.c.line }}>
            <Txt size="meta" color="muted">
              {label}
            </Txt>
            {typeof value === 'string' ? <Txt>{value}</Txt> : value}
          </View>
        ))}
    </View>
  );
}
