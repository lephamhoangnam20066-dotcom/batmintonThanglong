import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { ConversationList } from "@/components/domain/conversation-list";
import { MessageThread } from "@/components/domain/message-thread";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireUser } from "@/server/auth/guards";
import { getThread, listConversations, startConversation } from "@/server/services/messaging";
import { isAppError } from "@/server/errors";

export const metadata: Metadata = { title: "Tin nhắn" };
export const dynamic = "force-dynamic";

export default async function AccountMessages({ searchParams }: { searchParams: Promise<{ c?: string; venue?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireUser()]);
  if (sp.venue) {
    let id: string | null = null; let error: string | null = null;
    try { id = await startConversation(user, sp.venue); } catch (e) { error = isAppError(e) ? e.message : "Không mở được cuộc trò chuyện."; }
    if (id) redirect(`/account/messages?c=${id}`);
    return <><PageHeader title="Tin nhắn" /><Alert tone="danger">{error}</Alert></>;
  }
  const rows = await listConversations("CUSTOMER", { userId: user.id });
  const active = sp.c && rows.some((r) => r.id === sp.c) ? sp.c : undefined;
  const thread = active ? await getThread(user, active).catch(() => null) : null;
  return (
    <>
      <PageHeader title="Tin nhắn" description="Trao đổi trực tiếp với cơ sở. Đừng chia sẻ mật khẩu hay mã OTP trong tin nhắn." />
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <ConversationList rows={rows} active={active} basePath="/account/messages" />
        {thread && active ? (
          <section aria-label={`Cuộc trò chuyện với ${thread.conv.venueName}`}><h2 className="mb-2 font-bold">{thread.conv.venueName}</h2>
            <MessageThread key={active} conversationId={active} self="CUSTOMER" initial={thread.messages.map((m) => ({ id: m.id, side: m.side, body: m.body, createdAt: m.createdAt.toISOString() }))} /></section>
        ) : <EmptyState icon={<MessageCircle className="size-6" />} title="Chọn một cuộc trò chuyện" description="Hoặc mở trang một cơ sở và bấm “Nhắn tin cho chủ sân” để bắt đầu." />}
      </div>
    </>
  );
}
