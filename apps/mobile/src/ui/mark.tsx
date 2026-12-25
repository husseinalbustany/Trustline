import Svg, { Circle, Path } from 'react-native-svg';
import { useApp } from '../state/app';

/** The app's mark: one line from a report to its close, in the shape of a T. */
export function Mark({ size = 48 }: { size?: number }) {
  const { theme } = useApp();
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessible={false}>
      <Path d="M8 12h32M24 12v24" stroke={theme.c.thread} strokeWidth={5} strokeLinecap="round" fill="none" />
      <Circle cx={8} cy={12} r={5.5} fill={theme.c.deck} stroke={theme.c.thread} strokeWidth={3} />
      <Circle cx={40} cy={12} r={5.5} fill={theme.c.deck} stroke={theme.c.thread} strokeWidth={3} />
      <Circle cx={24} cy={38} r={7.5} fill={theme.c.thread} />
    </Svg>
  );
}
