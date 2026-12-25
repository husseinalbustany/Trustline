import { Fragment, type ReactNode } from 'react';
import { View } from 'react-native';
import { useApp } from '../state/app';
import { Txt } from './base';

/** Bold as the web app's editor writes it: **words**. */
const inline = (text: string) =>
  text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
    i % 2 ? (
      <Txt key={i} weight={700}>
        {part}
      </Txt>
    ) : (
      part
    ),
  );

/** A document's text: paragraphs, and lines that start with a dash or a number as a list. */
export function Prose({ text }: { text: string }) {
  const { theme } = useApp();
  const out: ReactNode[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const item = /^(?:([-•*])|(\d{1,2})[.)])\s+(.*)$/.exec(line);
    out.push(
      item ? (
        <View key={i} style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ minWidth: 18, alignItems: 'center' }}>
            {item[2] ? (
              <Txt weight={600} color="accentText" tabular>
                {item[2]}
              </Txt>
            ) : (
              <View style={{ width: 7, height: 7, borderRadius: 4, marginTop: 9, backgroundColor: theme.c.accent }} />
            )}
          </View>
          <Txt style={{ flex: 1 }}>{inline(item[3])}</Txt>
        </View>
      ) : (
        <Fragment key={i}>
          <Txt>{inline(line)}</Txt>
        </Fragment>
      ),
    );
  });
  return <View style={{ gap: 11 }}>{out}</View>;
}
