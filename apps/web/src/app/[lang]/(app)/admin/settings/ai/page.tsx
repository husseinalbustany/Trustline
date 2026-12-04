import { AiSettingsView } from "@/components/ai/ai-settings";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <AiSettingsView lang={lang} t={dict.ai} tabs={dict.admin.settings.tabs} features={dict.aiSettings} />;
}
