import { Suspense } from "react";
import { MeetingPage } from "@/components/committees/meeting-page";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  // The signature's own words are the packs', already through language review.
  return <MeetingPage lang={lang} t={dict.committees} a={dict.actions} signature={{ ...dict.packs.signature, cancel: dict.ui.cancel }} />;
}

// The id is only known at request time, so this page streams in.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
