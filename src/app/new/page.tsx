import { redirect } from "next/navigation";
import { ManualBriefClient } from "@/components/ManualBriefClient";
import { getServerSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function NewBriefPage() {
  const user = await getServerSession();
  if (!user) {
    redirect("/connect");
  }

  return <ManualBriefClient />;
}
