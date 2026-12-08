import { ClerkBoundary } from "@/components/app-providers";

// /ai/start checks whether the visitor is already signed in to send them on to
// their workspace, so it is the one marketing route that loads Clerk.
export default function AiStartLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <ClerkBoundary>{children}</ClerkBoundary>;
}
