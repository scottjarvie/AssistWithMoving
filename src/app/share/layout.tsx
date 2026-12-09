import { AppProviders } from "@/components/app-providers";

// Shared packets load through a Convex action, so this route keeps the full
// client providers that marketing pages no longer ship.
export default function ShareLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <AppProviders>{children}</AppProviders>;
}
