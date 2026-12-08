import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EditGroupForm, LeaveGroupButton, OwnerButtons, RemoveMemberButton } from "@/components/domain/group-actions";
import { ShareButton } from "@/components/domain/share-button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { getGroupForMember } from "@/server/services/groups";

export const metadata: Metadata = { title: "Chi tiết nhóm", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function GroupDetail({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = [await params, await requireUser()];
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const g = await getGroupForMember(user.id, id);
  if (!g) notFound();
  return (
    <>
      <div className="mb-4"><Link href="/account/groups" className="text-sm text-primary hover:underline">← Tất cả nhóm</Link></div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold tracking-tight">{g.name}</h1>{g.description && <p className="mt-1 text-muted-foreground">{g.description}</p>}<p className="mt-1 text-sm text-muted-foreground">Chủ nhóm: {g.ownerName}</p></div>
        {!g.isOwner && <LeaveGroupButton groupId={g.id} />}
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <Card><CardHeader><CardTitle>Thành viên ({g.members.length})</CardTitle></CardHeader><CardContent>
          <ul className="divide-y">{g.members.map((m) => (
            <li key={m.userId} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{m.name}{m.isOwner && <Badge tone="success" className="ml-2">Chủ nhóm</Badge>}{m.userId === user.id && <span className="ml-2 text-xs text-muted-foreground">(bạn)</span>}</span>{g.isOwner && !m.isOwner && <RemoveMemberButton groupId={g.id} userId={m.userId} name={m.name} />}</li>
          ))}</ul>
          <p className="mt-4 text-sm text-muted-foreground">Muốn mời nhóm này vào một trận? Mở trận của bạn ở <Link href="/account/matches" className="font-semibold text-primary hover:underline">Trận đấu của tôi</Link> rồi dùng mục “Mời bạn bè”.</p>
        </CardContent></Card>
        {g.isOwner && (
          <div className="space-y-6 self-start">
            <Card><CardHeader><CardTitle>Mã mời</CardTitle></CardHeader><CardContent className="space-y-3">
              <p className="select-all rounded-md bg-muted px-3 py-2 text-center font-mono text-lg tracking-widest" aria-label="Mã mời nhóm">{g.inviteCode}</p>
              <p className="text-sm text-muted-foreground">Ai có mã này vào được nhóm. Đổi mã nếu lỡ gửi nhầm người — mã cũ sẽ hết hiệu lực ngay.</p>
              <div className="flex flex-wrap gap-2"><ShareButton title={`Tham gia nhóm ${g.name}`} path={`/account/groups/join/${g.inviteCode}`} /></div>
              <OwnerButtons groupId={g.id} />
            </CardContent></Card>
            <Card><CardHeader><CardTitle>Sửa thông tin nhóm</CardTitle></CardHeader><CardContent><EditGroupForm groupId={g.id} name={g.name} description={g.description} /></CardContent></Card>
          </div>
        )}
      </div>
    </>
  );
}
