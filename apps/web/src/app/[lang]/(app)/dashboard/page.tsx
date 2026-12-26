import { DashboardView } from "@/components/dashboard/dashboard-view";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <DashboardView lang={lang} t={dict.dashboard} i={dict.incidents} c={dict.calendar} m={dict.reports.measures} />;
}
