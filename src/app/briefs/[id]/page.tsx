import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BriefEditorClient } from "@/components/BriefEditorClient";
import { getServerSession } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function BriefDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getServerSession();
  if (!user) {
    redirect("/connect");
  }

  const { id } = await params;
  const brief = await getStore().getBrief(user.uid, id);
  if (!brief) {
    notFound();
  }

  return (
    <div className="stack">
      <BriefEditorClient initialBrief={brief} />
      <div className="muted" style={{ fontSize: "0.8rem" }}>
        Raw chat transcripts are discarded immediately after brief creation.{" "}
        <Link href="/" style={{ color: "var(--primary)" }}>
          Return to Dashboard
        </Link>
      </div>
    </div>
  );
}
