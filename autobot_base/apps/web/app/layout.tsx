import type { ReactNode } from "react";

export const metadata = { title: "Agentbase" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 480, margin: "4rem auto", padding: "0 1rem" }}>
        <main>{children}</main>
      </body>
    </html>
  );
}
