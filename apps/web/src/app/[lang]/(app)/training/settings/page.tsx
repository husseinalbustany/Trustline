import { TrainingSettingsPage } from "@/components/training/settings";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <TrainingSettingsPage lang={lang} t={dict.training} />;
}
