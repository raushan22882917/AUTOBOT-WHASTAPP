import type { ReactNode } from "react";
import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import "./globals.css";
import "./design.css";
import { Consent } from "./_components/consent";

export const metadata: Metadata = {
  title: "Convoro | AI agents trained on your own content",
  applicationName: "Convoro",
  description: "Build support and sales agents that answer from your sources, cite them, take action, and hand off to humans.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        {children}
        <Consent />
      </body>
    </html>
  );
}
