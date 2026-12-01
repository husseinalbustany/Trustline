import { Suspense } from "react";
import { ActionPage } from "@/components/actions/action-page";
import { getDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getDictionary(lang);
  // An incident's action, served by the incidents module: for a client
  // without the actions module's tracker.
  return <ActionPage lang={lang} t={dict.actions} base="/incidents/actions" />;
}

// The id is only known at request time, so this page streams in.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
