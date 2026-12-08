import type { Metadata } from "next";
import Link from "next/link";
import { Users } from "lucide-react";
import { CreateGroupForm, JoinGroupForm } from "@/components/domain/group-actions";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { GROUP_LIMITS, listMyGroups } from "@/server/services/groups";

export const metadata: Metadata = { title: "Nhóm bạn" };
export const dynamic = "force-dynamic";

export default async function GroupsPage() {
  const user = await requireUser();
  const groups = await listMyGroups(user.id);
  return (
    <>
      <PageHeader title="Nhóm bạn" description="Lập nhóm người chơi quen để mời cả nhóm vào trận chỉ với một lần bấm." />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <section aria-labelledby="my-groups">
          <h2 id="my-groups" className="mb-3 text-lg font-bold">Nhóm của tôi</h2>
          {groups.length === 0 ? <EmptyState icon={<Users className="size-6" />} title="Bạn chưa ở trong nhóm nào" description="Tạo nhóm mới hoặc nhập mã mời mà bạn bè gửi." /> : (
            <ul className="space-y-2">{groups.map((g) => (
              <li key={g.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0"><Link href={`/account/groups/${g.id}`} className="font-semibold text-primary hover:underline">{g.name}</Link><p className="text-sm text-muted-foreground">{g.memberCount} thành viên{g.isOwner ? "" : ` · chủ nhóm ${g.ownerName}`}</p></div>
                {g.isOwner && <Badge tone="success">Chủ nhóm</Badge>}
              </Card></li>
            ))}</ul>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Mỗi người làm chủ tối đa {GROUP_LIMITS.owned} nhóm, ở tối đa {GROUP_LIMITS.joined} nhóm; mỗi nhóm tối đa {GROUP_LIMITS.members} người. Thành viên chỉ thấy tên của nhau.</p>
        </section>
        <div className="space-y-6 self-start">
          <Card><CardHeader><CardTitle>Tạo nhóm mới</CardTitle></CardHeader><CardContent><CreateGroupForm /></CardContent></Card>
          <Card><CardHeader><CardTitle>Vào nhóm bằng mã</CardTitle></CardHeader><CardContent><JoinGroupForm /></CardContent></Card>
        </div>
      </div>
    </>
  );
}
