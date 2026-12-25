import { AccessibilityInfo } from 'react-native';

/** Whether this person's phone asks for less motion. Read once as the app opens, then as it changes. */
let still = false;
void AccessibilityInfo.isReduceMotionEnabled().then((on) => (still = on), () => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', (on) => (still = on));

export const isStill = () => still;
/** A movement's length: none where less motion is asked for, so that it arrives at once. */
export const ms = (length: number) => (still ? 0 : length);
