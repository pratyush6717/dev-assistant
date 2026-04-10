import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rahi Dev Assistant",
  description: "Claude-powered developer assistant for the Rahi Platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
