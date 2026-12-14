import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Chakra_Petch, Orbitron, Permanent_Marker, Pixelify_Sans, Space_Grotesk, Space_Mono, Unbounded, VT323 } from "next/font/google";
import { ArcShell } from "@/components/arc/ArcShell";
import { WebVitals } from "./web-vitals";

// ARC's type system. Each font is exposed as a CSS variable; globals.css decides where it is used,
// and the board's font picker offers all of them (see BOARD_FONTS in lib/board-types.ts).
const body = Space_Grotesk({ subsets: ["latin"], variable: "--font-body" });
const display = Chakra_Petch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display" });
const pixel = Pixelify_Sans({ subsets: ["latin"], variable: "--font-pixel" });
const terminal = VT323({ subsets: ["latin"], weight: "400", variable: "--font-terminal" });
const code = Space_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-code" });
const cyber = Orbitron({ subsets: ["latin"], weight: ["500", "700", "900"], variable: "--font-cyber" });
const marker = Permanent_Marker({ subsets: ["latin"], weight: "400", variable: "--font-marker" });
// Runs before the page paints, so the saved skin and mode are applied without a flash.
// Defaults: the simple skin in light mode. Skin names must match SKINS in ThemeToggle.tsx.
const themeScript = `(function(){var d=document.documentElement,s="simple",m="light";try{var a=localStorage.getItem("arc-skin");if(a==="retro"||a==="neon"||a==="ghost")s=a;if(localStorage.getItem("arc-theme")==="dark")m="dark"}catch(e){}d.dataset.skin=s;d.classList.add(m)})()`;

const wide = Unbounded({ subsets: ["latin"], variable: "--font-wide" });

const fonts = [body, display, pixel, terminal, code, cyber, marker, wide].map((font) => font.variable).join(" ");

export const metadata: Metadata = {
  title: "ARC",
  description: "Archive · Relationships · Continuity",
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={fonts} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="antialiased">
        <WebVitals />
        <ArcShell>{children}</ArcShell>
      </body>
    </html>
  );
}