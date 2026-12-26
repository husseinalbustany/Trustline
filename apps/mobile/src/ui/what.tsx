import { ArrowDown, CalendarDays, ChartLine, FileText, GraduationCap, ListChecks, ShieldAlert, TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';
import { aboutOf, featuresOf, moreOnComputer, waitingIn, type FeatureKey } from '../lib/features';
import { numberText } from '../lib/format';
import type { Work } from '../lib/today';
import { glass, lit } from '../light';
import { useOpen } from '../nav';
import { useApp } from '../state/app';
import { Glyph, Press, Row, Txt, type IconType } from './base';

const icons: Record<FeatureKey, IconType> = { incidents: TriangleAlert, documents: FileText, training: GraduationCap, actions: ListChecks, risks: ShieldAlert, figures: ChartLine, dates: CalendarDays };

/**
 * What Trustline is, in its own words, and what it does: each part this
 * person may open, in plain words, with what waits for them in it. The way
 * into every part, so it earns its place every day.
 */
export function What({ work, toRing }: { work: Work[] | null; toRing: () => void }) {
  const app = useApp();
  const { t, theme, lang, session } = app;
  const open = useOpen();
  const features = featuresOf(app);
  const waiting = waitingIn(work ?? []);
  const rows = features.reduce<(typeof features)[]>((all, f, i) => (i % 2 ? all.at(-1)!.push(f) : all.push([f]), all), []);
  return (
    <View style={{ gap: 14 }}>
      <Txt size="display" header color="#ffffff" style={{ marginTop: 2 }}>
        {t('whatTitle')}
      </Txt>
      <Txt color="deckFg">{t(aboutOf(app.has))}</Txt>
      {!!work?.length && (
        <Press onPress={toRing} label={`${t('waitingForYou')}: ${work.length}`} style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 40, borderRadius: 20, paddingHorizontal: 14, backgroundColor: glass.lift }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: lit(work.some((w) => w.late) ? 'late' : 'waiting', theme.look) }} />
          <Txt size="label" weight={600} color="#ffffff">
            {t('waitingForYou')}: {numberText(work.length, lang)}
          </Txt>
          <ArrowDown size={16} color="#ffffff" strokeWidth={2.4} />
        </Press>
      )}
      <View style={{ gap: 10 }}>
        {rows.map((row) => (
          <Row key={row[0].key} gap={10} style={{ alignItems: 'stretch' }}>
            {row.map((f) => {
              const n = waiting[f.key];
              return (
                <View key={f.key} style={{ flex: 1, borderRadius: theme.radius.panel, borderWidth: 1, borderColor: glass.edge, backgroundColor: glass.fill }}>
                  <Press onPress={() => open(f.go)} label={[t(f.title), t(f.text), n ? `${t('waitingForYou')}: ${n}` : ''].filter(Boolean).join('. ')} style={{ minHeight: 122, padding: 13, gap: 4 }}>
                    <Row style={{ justifyContent: 'space-between', minHeight: 28, marginBottom: 2 }}>
                      <Glyph icon={icons[f.key]} size={24} color={theme.c.thread} strokeWidth={1.9} />
                      {n ? (
                        <View style={{ minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' }}>
                          <Txt size="micro" weight={700} tabular color="#0b2425">
                            {numberText(n, lang)}
                          </Txt>
                        </View>
                      ) : null}
                    </Row>
                    <Txt size="label" weight={600} color="#ffffff">
                      {t(f.title)}
                    </Txt>
                    <Txt size="meta" color="deckMuted">
                      {t(f.text)}
                    </Txt>
                  </Press>
                </View>
              );
            })}
          </Row>
        ))}
      </View>
      {moreOnComputer(session!) && (
        <Txt size="meta" color="deckMuted">
          {t('onComputer')}
        </Txt>
      )}
    </View>
  );
}
