import { ClerkBoundary } from "@/components/app-providers";

// Sign-in and sign-up render Clerk's hosted components, so they need the Clerk
// provider (but no Convex client).
export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <ClerkBoundary>{children}</ClerkBoundary>;
}
