import { TwoFactorSettings } from "@/components/auth/two-factor-settings";
import { NotificationPreferences } from "@/components/notifications/preferences";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

export default async function Page({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return (
    <>
      <NotificationPreferences lang={lang} t={dict.notifications.preferences} />
      {/* One's own sign-in security sits with one's own preferences. */}
      <div className="mt-6 max-w-3xl">
        <TwoFactorSettings lang={lang} t={dict.auth.twoFactor} appName={dict.app.name} />
      </div>
    </>
  );
}
