import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// IBM Plex from the design system's own files: Sans 400/500/600, Mono 400/500.
const plexSans = localFont({
  src: [
    { path: "../../design-system/fonts/IBMPlexSans-Regular.woff2", weight: "400" },
    { path: "../../design-system/fonts/IBMPlexSans-Medium.woff2", weight: "500" },
    { path: "../../design-system/fonts/IBMPlexSans-SemiBold.woff2", weight: "600" },
  ],
  variable: "--font-plex-sans",
});

const plexMono = localFont({
  src: [
    { path: "../../design-system/fonts/IBMPlexMono-Regular.woff2", weight: "400" },
    { path: "../../design-system/fonts/IBMPlexMono-Medium.woff2", weight: "500" },
  ],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "Coverline",
  description: "Policy administration for Startup Liability: issue, change, correct and cancel, with every dollar traced.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
