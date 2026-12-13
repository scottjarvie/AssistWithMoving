import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { InstallPrompt } from "@/components/install-prompt";
import { APPEARANCE_BOOT_SCRIPT } from "@/lib/appearance";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Reserve the first font request for body copy. Code samples can fetch Mono on demand.
const geistMono = Geist_Mono({
  preload: false,
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "https://movingmanifest.com",
  ),
  title: {
    default: "Assist With Moving",
    template: "%s | Assist With Moving",
  },
  description:
    "A durable move-planning workspace shared by you and your chosen AI.",
  applicationName: "Assist With Moving",
  openGraph: {
    title: "Assist With Moving",
    description:
      "Organize the changing plan, places, belongings, evidence, decisions, and handoffs for your move.",
    siteName: "Assist With Moving",
    type: "website",
  },
  robots: {
    index: true,
    follow: true,
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Assist With Moving",
  },
  icons: {
    icon: "/icon.svg",
    apple: { url: "/icons/apple-touch-icon-2026-11.png", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = {
  themeColor: "#151411",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

const extensionHydrationGuard = `
(function () {
  if (!/^(localhost|127\\.0\\.0\\.1|\\[::1\\])$/.test(window.location.hostname)) return;
  var noisyClass = "keychainify-checked";
  function clean(root) {
    if (!root) return;
    if (root.classList && root.classList.contains(noisyClass)) {
      root.classList.remove(noisyClass);
    }
    if (root.getAttribute && root.getAttribute("class") === "") {
      root.removeAttribute("class");
    }
    if (!root.querySelectorAll) return;
    var nodes = root.querySelectorAll("." + noisyClass + ', [class=""]');
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].classList.remove(noisyClass);
      if (nodes[i].getAttribute("class") === "") {
        nodes[i].removeAttribute("class");
      }
    }
  }
  clean(document.documentElement);
  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i += 1) {
      var mutation = mutations[i];
      if (mutation.type === "attributes") {
        clean(mutation.target);
      }
      for (var j = 0; j < mutation.addedNodes.length; j += 1) {
        clean(mutation.addedNodes[j]);
      }
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
    childList: true,
    subtree: true
  });
  window.addEventListener("load", function () {
    clean(document.documentElement);
    window.setTimeout(function () {
      observer.disconnect();
    }, 1000);
  }, { once: true });
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Clerk, Convex and toasts mount in the (product), (auth), share and
  // /ai/start layouts so signed-out marketing pages ship none of that
  // JavaScript. The install prompt stays here: it needs neither, shows iOS
  // Add to Home Screen help on public pages, and must catch Android's
  // beforeinstallprompt whichever page fires it.
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // The boot script below may add .light or .dark before React hydrates.
      suppressHydrationWarning
    >
      <body className="min-h-full bg-background text-foreground">
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_BOOT_SCRIPT }} />
        {process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_LOCAL_DEVELOPMENT_MODE ? <aside className="sticky top-0 z-50 border-b border-border bg-muted px-3 py-2 text-center text-sm text-foreground" data-local-data-mode={process.env.NEXT_PUBLIC_LOCAL_DEVELOPMENT_MODE}>{process.env.NEXT_PUBLIC_LOCAL_DEVELOPMENT_MODE === "live" ? "Local site · Live data · Changes affect your real account." : "Development data · Changes stay here."}</aside> : null}
        {process.env.NODE_ENV === "development" ? (
          <Script
            id="extension-hydration-guard"
            strategy="beforeInteractive"
            dangerouslySetInnerHTML={{ __html: extensionHydrationGuard }}
          />
        ) : null}
        {children}
        <InstallPrompt />
      </body>
    </html>
  );
}
