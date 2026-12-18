import { WhatsAppInbox } from "@/components/whatsapp/inbox";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <WhatsAppInbox lang={lang} t={dict.whatsapp.inbox} />;
}
