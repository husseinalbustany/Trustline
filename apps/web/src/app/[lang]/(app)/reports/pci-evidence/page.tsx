import { Suspense } from "react";
import { PciEvidence } from "@/components/reports/pci-evidence";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

async function Content({ params }: { params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  // The twelve requirements and who-is-responsible are worded once, with the providers' matrix.
  return <PciEvidence lang={lang} t={dict.pciEvidence} matrix={dict.providers.matrix} incidentStatus={dict.incidents.status} />;
}

// The profile's wording is read at request time, so this page streams in.
export default function Page({ params }: { params: LangParams }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
