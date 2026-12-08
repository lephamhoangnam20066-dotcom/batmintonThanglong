import type { Metadata } from "next";
import Link from "next/link";
import { JoinGroupForm } from "@/components/domain/group-actions";
import { Alert, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { isAppError } from "@/server/errors";
import { previewGroupByCode } from "@/server/services/groups";

export const metadata: Metadata = { title: "Tham gia nhóm", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function JoinGroupPage({ params }: { params: Promise<{ code: string }> }) {
  const [{ code }, user] = [await params, await requireUser()];
  let preview: Awaited<ReturnType<typeof previewGroupByCode>> | null = null, error: string | null = null;
  try { preview = await previewGroupByCode(user, decodeURIComponent(code)); } catch (e) { if (isAppError(e)) error = e.message; else throw e; }
  return (
    <div className="mx-auto max-w-lg">
      <Card><CardHeader><CardTitle>Tham gia nhóm bạn</CardTitle></CardHeader><CardContent className="space-y-4">
        {error || !preview ? <Alert tone="danger">{error}</Alert> : preview.alreadyMember ? <Alert tone="info">Bạn đã ở trong nhóm “{preview.name}”. <Link href={`/account/groups/${preview.id}`} className="font-semibold underline">Mở nhóm</Link></Alert> : (
          <>
            <div><p className="text-xl font-bold">{preview.name}</p>{preview.description && <p className="text-muted-foreground">{preview.description}</p>}<p className="mt-1 text-sm text-muted-foreground">Chủ nhóm {preview.ownerName} · {preview.memberCount} thành viên</p></div>
            {preview.full ? <Alert tone="warning">Nhóm đã đủ người.</Alert> : <JoinGroupForm defaultCode={decodeURIComponent(code)} />}
          </>
        )}
        <Link href="/account/groups" className="block text-sm text-primary hover:underline">← Nhóm bạn của tôi</Link>
      </CardContent></Card>
    </div>
  );
}
