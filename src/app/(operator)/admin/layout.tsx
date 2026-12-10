import type { Metadata } from "next";
import "@/components/admin/commandCenter/admin-command-center.css";
import "@/components/admin/moving-admin.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
