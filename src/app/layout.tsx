import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import { MotionConfig } from "framer-motion";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const siteUrl =
  process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://weundy1.onrender.com";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "WEUNDY | MC/DOT Authority Marketplace",
    template: "%s | WEUNDY",
  },
  description:
    "Find, verify, and make a move on US motor carrier and USDOT authority listings. Live FMCSA checks, private offers, and transparent deal tools.",
  applicationName: "WEUNDY Authority Marketplace",
  openGraph: {
    title: "WEUNDY | MC/DOT Authority Marketplace",
    description: "A clearer route to carrier authority trading.",
    type: "website",
    siteName: "WEUNDY",
    images: ["/authoritylot/hero-trucks-banner.jpeg"],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans antialiased">
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
      </body>
    </html>
  );
}