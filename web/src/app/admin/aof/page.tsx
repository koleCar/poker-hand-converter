import type { Metadata } from "next";
import { AdminShell } from "../../../components/admin/AdminShell";
import { AofScreen } from "../../../components/admin/aof/AofScreen";
import { getDict } from "../../../lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return { title: en.admin.metaTitle, robots: { index: false, follow: false } };
}

/** Admin: All-in or Fold tables (`20271205090000_aof_tables.sql`). Client-rendered; RLS shows admins only. */
export default function AdminAofPage() {
  return (
    <AdminShell>
      <AofScreen />
    </AdminShell>
  );
}
