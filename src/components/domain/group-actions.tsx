"use client";

import { ActionButton, ActionForm, FFInput, FFTextarea } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/primitives";
import { createGroupAction, deleteGroupAction, inviteToMatchAction, joinGroupAction, leaveGroupAction, regenerateCodeAction, removeMemberAction, respondInvitationAction, updateGroupAction } from "@/server/actions/groups";

export function CreateGroupForm() {
  return (
    <ActionForm action={createGroupAction} submit="Tạo nhóm" toastOnSuccess={false}>
      <FFInput name="name" label="Tên nhóm" required maxLength={60} placeholder="Hội cầu lông tối thứ 6" />
      <FFTextarea name="description" label="Mô tả (không bắt buộc)" rows={2} maxLength={200} />
    </ActionForm>
  );
}

export function JoinGroupForm({ defaultCode }: { defaultCode?: string }) {
  return (
    <ActionForm action={joinGroupAction} submit="Vào nhóm" toastOnSuccess={false}>
      <FFInput name="code" label="Mã mời" required maxLength={40} defaultValue={defaultCode} autoComplete="off" spellCheck={false} className="uppercase" hint="Chủ nhóm gửi cho bạn mã gồm 10 ký tự" />
    </ActionForm>
  );
}

export function EditGroupForm({ groupId, name, description }: { groupId: string; name: string; description: string | null }) {
  return (
    <ActionForm action={updateGroupAction} submit="Lưu thay đổi">
      <input type="hidden" name="groupId" value={groupId} />
      <FFInput name="name" label="Tên nhóm" required maxLength={60} defaultValue={name} />
      <FFTextarea name="description" label="Mô tả" rows={2} maxLength={200} defaultValue={description ?? ""} />
    </ActionForm>
  );
}

export function OwnerButtons({ groupId }: { groupId: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionButton action={regenerateCodeAction} fields={{ groupId }} confirm="Đổi mã mời? Mã cũ sẽ không dùng được nữa (người đã ở trong nhóm không bị ảnh hưởng)." variant="outline">Đổi mã mời</ActionButton>
      <ActionButton action={deleteGroupAction} fields={{ groupId }} confirm="Xóa nhóm này? Thành viên sẽ được báo và không hoàn tác được." variant="outline">Xóa nhóm</ActionButton>
    </div>
  );
}

export const LeaveGroupButton = ({ groupId }: { groupId: string }) =>
  <ActionButton action={leaveGroupAction} fields={{ groupId }} confirm="Rời nhóm này?" variant="outline" size="md">Rời nhóm</ActionButton>;

export const RemoveMemberButton = ({ groupId, userId, name }: { groupId: string; userId: string; name: string }) =>
  <ActionButton action={removeMemberAction} fields={{ groupId, userId }} confirm={`Loại ${name} khỏi nhóm?`} variant="ghost">Loại</ActionButton>;

type InviteOption = { id: string; name: string; members: Array<{ userId: string; name: string; state: "FREE" | "JOINED" | "PENDING" | "ACCEPTED" | "DECLINED" }> };
const STATE: Record<string, [string, "success" | "neutral" | "warning" | "info"]> = { JOINED: ["Đã tham gia", "success"], ACCEPTED: ["Đã tham gia", "success"], PENDING: ["Đã mời", "info"], DECLINED: ["Đã từ chối", "neutral"] };

/** Bảng "Mời bạn bè" của chủ trận: mời cả nhóm hoặc từng người trong nhóm của mình. */
export function InvitePanel({ code, groups }: { code: string; groups: InviteOption[] }) {
  if (groups.length === 0) return <p className="text-sm text-muted-foreground">Bạn chưa có nhóm bạn nào. Tạo hoặc vào một nhóm ở mục “Nhóm bạn” để mời người chơi quen vào trận.</p>;
  return (
    <div className="space-y-5">
      {groups.map((g) => {
        const free = g.members.filter((m) => m.state === "FREE").length;
        return (
          <section key={g.id} aria-label={`Nhóm ${g.name}`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{g.name}</h3>
              {free > 0 && <ActionButton action={inviteToMatchAction} fields={{ code, groupId: g.id }} variant="outline">Mời cả nhóm ({free} người)</ActionButton>}
            </div>
            {g.members.length === 0 ? <p className="text-sm text-muted-foreground">Nhóm này chưa có thành viên nào khác.</p> : (
              <ul className="divide-y rounded-lg border">{g.members.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm"><span>{m.name}</span>
                  {m.state === "FREE" ? <ActionButton action={inviteToMatchAction} fields={{ code, userId: m.userId }} variant="ghost">Mời</ActionButton> : <Badge tone={STATE[m.state]![1]}>{STATE[m.state]![0]}</Badge>}
                </li>
              ))}</ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function InvitationButtons({ code }: { code: string }) {
  return (
    <div className="flex gap-2">
      <ActionButton action={respondInvitationAction} fields={{ code, accept: "1" }} variant="default" size="md">Tham gia</ActionButton>
      <ActionButton action={respondInvitationAction} fields={{ code, accept: "0" }} variant="outline" size="md">Từ chối</ActionButton>
    </div>
  );
}
