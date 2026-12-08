import type { Metadata } from "next";
import { MessageCircle } from "lucide-react";
import { ConversationList } from "@/components/domain/conversation-list";
import { MessageThread } from "@/components/domain/message-thread";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { requireOwnerArea } from "@/server/auth/guards";
import { getOwnerContext } from "@/server/services/owner-context";
import { getThread, listConversations } from "@/server/services/messaging";

export const metadata: Metadata = { title: "Tin nhắn khách hàng" };
export const dynamic = "force-dynamic";

export default async function OwnerMessages({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const [sp, user] = await Promise.all([searchParams, requireOwnerArea()]);
  const ctx = await getOwnerContext(user);
  if (!ctx.can("message.reply")) return <Alert tone="danger">Tài khoản của bạn chưa được cấp quyền trả lời tin nhắn.</Alert>;
  const rows = await listConversations("VENUE", { venueIds: ctx.selectedVenueIds });
  const active = sp.c && rows.some((r) => r.id === sp.c) ? sp.c : undefined;
  const thread = active ? await getThread(user, active).catch(() => null) : null;
  return (
    <>
      <PageHeader title="Tin nhắn khách hàng" description="Trả lời khách quan tâm tới cơ sở của bạn. Tin trả lời được gửi với tên cơ sở." />
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <ConversationList rows={rows} active={active} basePath="/owner/messages" />
        {thread && active ? (
          <section aria-label={`Cuộc trò chuyện với ${thread.conv.customerName}`}><h2 className="mb-2 font-bold">{thread.conv.customerName}<span className="ml-2 text-sm font-normal text-muted-foreground">{thread.conv.venueName}</span></h2>
            <MessageThread key={active} conversationId={active} self="VENUE" initial={thread.messages.map((m) => ({ id: m.id, side: m.side, body: m.body, createdAt: m.createdAt.toISOString() }))} /></section>
        ) : <EmptyState icon={<MessageCircle className="size-6" />} title="Chọn một cuộc trò chuyện" />}
      </div>
    </>
  );
}
