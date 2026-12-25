import { addDays, dayText } from '../lib/format';
import { useApp } from '../state/app';

/** A day as people say it: today, tomorrow, yesterday, else its date. */
export function useDayWord() {
  const { t, lang } = useApp();
  return (day: string, today: string) =>
    day === today ? t('todayWord') : day === addDays(today, 1) ? t('tomorrow') : day === addDays(today, -1) ? t('yesterday') : dayText(day, lang, today);
}
