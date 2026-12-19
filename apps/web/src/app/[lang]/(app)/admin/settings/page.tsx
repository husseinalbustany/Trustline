import { SettingsView } from "@/components/admin/settings-view";
import { WhatsAppSettingsPanel } from "@/components/whatsapp/settings";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return (
    <>
    <SettingsView
      lang={lang}
      t={dict.admin}
      harm={dict.incidents.harm}
      moduleNames={dict.moduleNames}
      moduleSettings={{
        policiesSettings: dict.nav.items.policiesSettings,
        risksSettings: dict.nav.items.risksSettings,
        trainingSettings: dict.nav.items.trainingSettings,
        reportsSettings: dict.reports.settingsLink,
        actionsSettings: dict.actions.settings.title,
        investigationsSettings: dict.investigations.settings.title,
      }}
    />
    <div className="mt-6 max-w-3xl">
      <WhatsAppSettingsPanel t={dict.whatsapp.settings} />
    </div>
    </>
  );
}
