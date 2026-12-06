import { Suspense } from "react";
import { SentEmailLog } from "@/components/admin/sent-email";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <SentEmailLog lang={lang} t={dict.sentEmail} tabs={dict.admin.settings.tabs} />;
}

// The filters are in the address, which is only known at request time, so
// this page streams in.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
