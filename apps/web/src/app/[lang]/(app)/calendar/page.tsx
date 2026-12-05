import { Suspense } from "react";
import { CalendarView } from "@/components/calendar/calendar-view";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <CalendarView lang={lang} t={dict.calendar} />;
}

// The view, period and filters are in the address, known only at request time.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
