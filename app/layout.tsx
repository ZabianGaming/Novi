import { DeploymentCapabilitiesProvider } from "./deployment-capabilities";
import { deploymentCapabilities } from "../modules/deployment/capabilities";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "./tv-browser.css";
import { ConnectionStatus } from "./connection-status";
import { DeviceRegistration } from "./device-registration";
import { OfflineBridge } from "./offline-bridge";
import { tvDisplayBootstrap } from "./tv/bootstrap";
import { displayAttributesSnapshot, iPadDisplayBootstrap } from "./ipad-display";
import { DisplayAttributes } from "./display-attributes";
import { NavigationFeedback } from "./navigation-feedback";
import { ClientErrorReporter } from "./client-error-reporter";
import { EmailLinkRedirect } from "./email-link-redirect";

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
  // iOS ignores SVG icons; Home Screen uses the opaque PNG from scripts/generate-app-icons.mjs.
  icons: { apple: "/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
  appleWebApp: { title: "Novi" },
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
    <html lang="en" suppressHydrationWarning>
      {/* Dark Reader leaves stylus-marked sheets unchanged and preserves them
          when toggled off. Only explicitly marked brand assets and media action colors are protected. */}
      <head>
        {/* Set the browser-local display mode before the first body paint. */}
        <script dangerouslySetInnerHTML={{ __html: tvDisplayBootstrap + iPadDisplayBootstrap + displayAttributesSnapshot }} />
        {/* A separate, untransformed sheet is required for the extension exclusion. */}
        {/* eslint-disable-next-line @next/next/no-css-tags */}
        <link rel="stylesheet" className="stylus" href="/media-action-colors.css" />
        {/* eslint-disable-next-line @next/next/no-css-tags */}
        <link rel="stylesheet" className="stylus" href="/brand-colors.css" />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable}`}><DeploymentCapabilitiesProvider value={deploymentCapabilities()}><EmailLinkRedirect /><ClientErrorReporter /><DisplayAttributes /><NavigationFeedback />{children}<DeviceRegistration /><ConnectionStatus /><OfflineBridge /></DeploymentCapabilitiesProvider></body>
    </html>
  );
}
