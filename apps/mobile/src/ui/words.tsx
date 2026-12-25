import { addDays, dayText } from '../lib/format';
import { useApp } from '../state/app';

/** A day as people say it, inside a sentence or at its `start`: today, tomorrow, yesterday, else its date. */
export function useDayWord() {
  const { t, lang } = useApp();
  return (day: string, today: string, start = false) => {
    const word = day === today ? t('todayWord') : day === addDays(today, 1) ? t('tomorrow') : day === addDays(today, -1) ? t('yesterday') : null;
    return word ? (start ? word : word.toLowerCase()) : dayText(day, lang, today);
  };
}
