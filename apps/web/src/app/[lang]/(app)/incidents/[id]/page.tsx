import { Suspense } from "react";
import { IncidentDetail } from "@/components/incidents/incident-detail";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return <IncidentDetail lang={lang} t={dict.incidents} r={dict.risks} ai={dict.insights} a={dict.actions} inv={dict.investigations} discussed={dict.committees.discussed} />;
}

// The id is only known at request time, so this page streams in.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
