import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next, Barlow_Semi_Condensed } from "next/font/google";
import "./globals.css";

// Barlow is drawn from highway signs: it reads from arm's length, which suits
// headings and big numbers. Atkinson Hyperlegible was made by the Braille
// Institute for legibility in poor conditions, which suits crews outdoors.
const display = Barlow_Semi_Condensed({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});
const body = Atkinson_Hyperlegible_Next({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
  adjustFontFallback: false,
});
const mono = Atkinson_Hyperlegible_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: "Routey",
  description: "Routes, crews, invoices and payments",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#15191c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
