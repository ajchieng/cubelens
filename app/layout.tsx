import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "CubeLens",
  description: "Motion-based speedcubing solve video analyzer.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
