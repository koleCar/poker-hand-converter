import type { Metadata } from "next";
import { AdminShell } from "../../../components/admin/AdminShell";
import { AdminAof } from "../../../components/admin/AdminAof";
import { getDict } from "../../../lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return { title: en.admin.metaTitle, robots: { index: false, follow: false } };
}

/** Admin: All-in or Fold tables (`20271205090000_aof_tables.sql`), the shared view (`@rail/ui/aof`). Client-rendered; RLS shows admins only. */
export default function AdminAofPage() {
  return (
    <AdminShell>
      <AdminAof />
    </AdminShell>
  );
}
