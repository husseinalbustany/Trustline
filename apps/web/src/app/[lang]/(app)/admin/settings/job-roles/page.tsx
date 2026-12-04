import { JobRoleSettings } from "@/components/training/job-roles";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <JobRoleSettings lang={lang} t={dict.training} tabs={dict.admin.settings.tabs} />;
}
