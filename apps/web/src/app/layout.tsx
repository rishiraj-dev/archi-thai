import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bangkok พ.3 Zoning & 3D Massing Studio",
  description: "Interactive Bangkok Zone พ.3 (Commercial) regulatory envelope & 3D concept massing tool",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
