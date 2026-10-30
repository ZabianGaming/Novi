import { DeploymentCapabilitiesProvider } from "./deployment-capabilities";
import { deploymentCapabilities } from "../modules/deployment/capabilities";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ConnectionStatus } from "./connection-status";
import { DeviceRegistration } from "./device-registration";
import { OfflineBridge } from "./offline-bridge";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Novi — Your media, beautifully unified",
  description:
    "A private, modular media platform for browsing, requesting, and playing the stories you own.",
  openGraph: {
    title: "Novi — Your media, beautifully unified",
    description: "A private, modular home for every story you own.",
    images: ["/og.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Novi — Your media, beautifully unified",
    description: "A private, modular home for every story you own.",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      {/* Dark Reader leaves stylus-marked sheets unchanged and preserves them
          when toggled off. Only the media action palette uses this sheet. */}
      <head>
        {/* Chromium 68 lacks globalThis, which the framework itself reads before
            application compatibility modules can initialize. Run before modules. */}
        <script dangerouslySetInnerHTML={{ __html: "if(typeof globalThis==='undefined'){window.globalThis=window;}" }} />
        {/* A separate, untransformed sheet is required for the extension exclusion. */}
        {/* eslint-disable-next-line @next/next/no-css-tags */}
        <link rel="stylesheet" className="stylus" href="/media-action-colors.css" />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable}`}><DeploymentCapabilitiesProvider value={deploymentCapabilities()}>{children}<DeviceRegistration /><ConnectionStatus /><OfflineBridge /></DeploymentCapabilitiesProvider></body>
    </html>
  );
}
