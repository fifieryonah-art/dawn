import type { Metadata, Viewport } from "next";

import "./globals.css";
import AuthGate from "./AuthGate";

export const metadata: Metadata = {
  title: "Dawn",
  description: "Your voice-first personal assistant",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthGate>{children}</AuthGate>
      </body>
    </html>
  );
}
