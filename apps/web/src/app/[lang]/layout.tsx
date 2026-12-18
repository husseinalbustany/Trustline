import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { direction, hasLocale, locales } from "@/i18n/config";
import { themeScript } from "@/components/shell/theme-script";
import { RequiredMessages } from "@/components/ui/required-messages";
import { getDictionary } from "@/i18n/dictionaries";
import { inter, jakarta, manrope, plexArabic } from "../fonts";
import "../globals.css";

// The phone's browser bars match the page, in either theme.
export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1318" },
  ],
};

export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export async function generateMetadata({
  params,
}: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const dict = await getDictionary(lang);
  return { title: dict.app.name, description: dict.app.tagline };
}

export default async function RootLayout({
  children,
  params,
}: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const dict = await getDictionary(lang);

  return (
    // The theme script sets data-theme before the first paint, so the
    // server's <html> and the one React finds differ by design.
    <html lang={lang} dir={direction(lang)} className={`h-full antialiased ${inter.variable} ${plexArabic.variable} ${jakarta.variable} ${manrope.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col">
        <RequiredMessages text={dict.ui.required} />
        {children}
      </body>
    </html>
  );
}
