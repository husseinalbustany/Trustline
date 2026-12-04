import { ReportForm } from "@/components/incidents/report-form";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return (
    <ReportForm lang={lang} t={dict.incidents} heading={dict.reportIncident} />
  );
}
