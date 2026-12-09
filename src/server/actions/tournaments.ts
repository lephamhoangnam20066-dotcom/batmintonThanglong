"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertUser } from "../auth/guards";
import { failFrom, idString, parseForm, runAction, type ActionState } from "./helpers";
import { cancelTournament, createTournament, payTeamFeeDemo, publishTournament, registerTeam, reportResult, reviewTeam, setTeamFeeReceived, startTournament, updateTournament, withdrawTeam } from "../services/tournaments";

const refresh = (id?: string) => { revalidatePath("/tournaments"); revalidatePath("/account/tournaments"); if (id) revalidatePath(`/tournaments/${id}`); };
const blank = (v: unknown) => (v === "" ? undefined : v);

const tournamentSchema = z.object({
  name: z.string().trim().min(3, "Tên giải cần ít nhất 3 ký tự").max(100, "Tên giải tối đa 100 ký tự"),
  description: z.preprocess(blank, z.string().trim().max(1000, "Mô tả tối đa 1000 ký tự").optional()),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày bắt đầu"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày kết thúc"),
  entryFee: z.preprocess(blank, z.coerce.number().int("Lệ phí phải là số nguyên").min(0, "Lệ phí không âm").max(10_000_000, "Lệ phí tối đa 10.000.000₫").default(0)),
  maxTeams: z.coerce.number({ message: "Nhập số đội tối đa" }).int("Số đội phải là số nguyên").min(2, "Tối thiểu 2 đội").max(32, "Tối đa 32 đội"),
  venueId: z.preprocess(blank, idString.optional()),
});

export async function createTournamentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(tournamentSchema, fd);
  if (!parsed.ok) return parsed.state;
  let id: string;
  try { id = (await createTournament(await assertUser(), parsed.data)).id; } catch (e) { return failFrom(e, fd); }
  refresh();
  redirect(`/tournaments/${id}?new=1`);
}

export async function updateTournamentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(tournamentSchema.extend({ id: idString }), fd);
  if (!parsed.ok) return parsed.state;
  return runAction(fd, async () => { await updateTournament(await assertUser(), parsed.data.id, parsed.data); refresh(parsed.data.id); return "Đã cập nhật giải."; });
}

export async function publishTournamentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const id = idString.parse(fd.get("id")); await publishTournament(await assertUser(), id); refresh(id); return "Đã mở đăng ký."; });
}

export async function cancelTournamentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const id = idString.parse(fd.get("id")); await cancelTournament(await assertUser(), id, String(fd.get("reason") ?? "")); refresh(id); return "Đã hủy giải."; });
}

export async function startTournamentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const id = idString.parse(fd.get("id")); const r = await startTournament(await assertUser(), id); refresh(id); return `Đã bốc thăm ${r.teams} đội, ${r.rounds} vòng.`; });
}

export async function registerTeamAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(z.object({ id: idString, name: z.string().trim().min(2, "Tên đội cần ít nhất 2 ký tự").max(40, "Tên đội tối đa 40 ký tự"), partnerName: z.preprocess(blank, z.string().trim().max(60, "Tối đa 60 ký tự").optional()) }), fd);
  if (!parsed.ok) return parsed.state;
  return runAction(fd, async () => { await registerTeam(await assertUser(), parsed.data.id, parsed.data); refresh(parsed.data.id); return "Đã gửi đăng ký — chờ ban tổ chức duyệt."; });
}

export async function withdrawTeamAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await withdrawTeam(await assertUser(), idString.parse(fd.get("teamId"))); refresh(idString.parse(fd.get("id"))); return "Đã rút đội khỏi giải."; });
}

export async function reviewTeamAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const approve = fd.get("approve") === "1"; await reviewTeam(await assertUser(), idString.parse(fd.get("teamId")), approve); refresh(idString.parse(fd.get("id"))); return approve ? "Đã duyệt đội." : "Đã từ chối đội."; });
}

export async function reportResultAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseForm(z.object({ id: idString, matchId: idString, winnerTeamId: z.string().uuid("Hãy chọn đội thắng"), scoreText: z.preprocess(blank, z.string().trim().max(40, "Tỷ số tối đa 40 ký tự").optional()) }), fd);
  if (!parsed.ok) return parsed.state;
  return runAction(fd, async () => { await reportResult(await assertUser(), parsed.data.matchId, { winnerTeamId: parsed.data.winnerTeamId, scoreText: parsed.data.scoreText }); refresh(parsed.data.id); return "Đã ghi kết quả."; });
}

export async function payTeamFeeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { await payTeamFeeDemo(await assertUser(), idString.parse(fd.get("teamId"))); refresh(idString.parse(fd.get("id"))); return "Đã đóng lệ phí (giả lập — không có tiền thật)."; });
}

export async function setTeamFeeReceivedAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(fd, async () => { const received = fd.get("received") === "1"; await setTeamFeeReceived(await assertUser(), idString.parse(fd.get("teamId")), received); refresh(idString.parse(fd.get("id"))); return received ? "Đã xác nhận nhận lệ phí." : "Đã hoàn tác xác nhận."; });
}
