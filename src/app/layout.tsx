import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { LocaleProvider } from "@/lib/i18n/LocaleProvider";
import { currentLang, currentLocaleName, t } from "@/lib/i18n";

// The locale comes from a runtime env var, so nothing may be prerendered at build time.
export const dynamic = "force-dynamic";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export function generateMetadata(): Metadata {
  return { title: t("app.title"), description: t("app.description") };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang={currentLang()}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <LocaleProvider locale={currentLocaleName()}>{children}</LocaleProvider>
      </body>
    </html>
  );
}
