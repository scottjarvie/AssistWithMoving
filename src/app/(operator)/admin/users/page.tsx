import { MovingAdminPage } from "@/components/admin/moving-admin-page";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ cursor?: string | string[] }> }) {
  const { cursor } = await searchParams;
  return <MovingAdminPage view="users" cursor={typeof cursor === "string" && cursor.length <= 4096 ? cursor : undefined} />;
}
