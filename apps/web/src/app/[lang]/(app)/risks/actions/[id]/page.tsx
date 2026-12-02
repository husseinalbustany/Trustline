import { redirect } from "next/navigation";

/**
 * The old page of a risk's action, retired (quality review 7): an action of
 * any source opens on its own page. Kept as an address so links already
 * sent (emails, bookmarks) still arrive.
 */
export default async function Page({ params }: PageProps<"/[lang]/risks/actions/[id]">) {
  const { lang, id } = await params;
  redirect(`/${lang}/actions/${encodeURIComponent(id)}`);
}
