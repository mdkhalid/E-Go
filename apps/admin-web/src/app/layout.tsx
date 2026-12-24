import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "E-Go Admin",
  description: "E-Go operations admin: rate cards, driver approvals, Finance Tracker.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          background: "#f6f7f9",
          color: "#111827",
        }}
      >
        {children}
      </body>
    </html>
  );
}
