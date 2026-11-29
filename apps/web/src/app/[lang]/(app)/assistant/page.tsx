import { AssistantView } from "@/components/ai/assistant";
import { getDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getDictionary(lang);
  return <AssistantView lang={lang} t={dict.assistant} types={dict.incidents.type} />;
}
