import { Suspense } from "react";
import { WhatsAppReview } from "@/components/whatsapp/review";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale } from "@/i18n/locale";

type Params = Promise<{ lang: string; id: string }>;

async function Content({ params }: { params: Params }) {
  const lang = await resolveLocale(params);
  const { id } = await params;
  const dict = await getSessionDictionary(lang);
  return <WhatsAppReview lang={lang} id={id} t={dict.whatsapp.review} inc={dict.incidents} />;
}

// The id is only known at request time, so this page streams in.
export default function Page({ params }: { params: Params }) {
  return (
    <Suspense>
      <Content params={params} />
    </Suspense>
  );
}
