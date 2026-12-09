import { describe, expect, it } from "vitest";
import { classifyText, classifyTicket, summarizeReviews } from "@/lib/classify";

describe("classifyText — không nhầm các từ va chạm khi bỏ dấu", () => {
  it.each([
    ["tôi đặt sân buổi tối cùng bạn bè, đến nơi thì có người hỏi", "neutral"], // tôi/tối/đặt/bạn/đến/hỏi — toàn từ thường, KHÔNG phải từ khóa
    ["mình đã đặt sân lúc 19h, đến sớm 10 phút", "neutral"],
    ["Sân đẹp, sạch sẽ, nhân viên thân thiện", "positive"],
    ["Sân bẩn, nhà vệ sinh hôi, nhân viên thái độ tệ", "negative"],
    ["Giá đắt quá, không nên đến", "negative"],
  ])("%s → %s", (text, expected) => {
    expect(classifyText(text).sentiment).toBe(expected);
  });

  it("'đặt' (book) không bị hiểu thành 'đắt' (expensive); 'bạn' không bị hiểu thành 'bẩn'; 'hỏi' không thành 'hôi'", () => {
    expect(classifyText("đặt sân giúp bạn").topics).toEqual([]);
    expect(classifyText("xin hỏi thêm về giờ mở cửa").topics).not.toContain("Vệ sinh");
    expect(classifyText("đặt sân giúp bạn").sentiment).toBe("neutral");
  });

  it("số sao định hướng cảm xúc nhưng văn bản nói ngược hẳn thì hạ về trung tính", () => {
    expect(classifyText("", 5).sentiment).toBe("positive");
    expect(classifyText("", 1).sentiment).toBe("negative");
    expect(classifyText("tệ, bẩn, hôi, thất vọng", 5).sentiment).toBe("neutral");
    expect(classifyText("tuyệt vời, sạch, đẹp, thoải mái", 1).sentiment).toBe("neutral");
  });

  it("phủ định: 'không tốt', 'không hài lòng', 'chưa sạch' là tiêu cực, không bị đếm thành tích cực", () => {
    for (const s of ["không tốt", "Không hài lòng về dịch vụ", "nhà vệ sinh chưa sạch", "khong hai long", "không thân thiện"]) expect(classifyText(s).sentiment).toBe("negative");
    expect(classifyText("không bẩn, rất sạch và thoải mái").sentiment).toBe("positive");
  });

  it("nhận diện chủ đề", () => {
    const t = classifyText("Mặt sân hơi trơn, đèn hơi tối quá, nhà vệ sinh sạch, nhân viên nhiệt tình, bãi xe rộng").topics;
    expect(t).toEqual(expect.arrayContaining(["Mặt sân", "Ánh sáng", "Vệ sinh", "Phục vụ", "Gửi xe"]));
  });

  it("ranh giới từ: 'sạch' không khớp bên trong từ dài hơn", () => {
    expect(classifyText("sạchsẽxyz").topics).toEqual([]);
  });

  it("gõ không dấu: chỉ cụm nhiều từ được nhận ('nha ve sinh', 'thai do te' → không; 'khong hai long' → tiêu cực)", () => {
    expect(classifyText("khong hai long").sentiment).toBe("negative");
    expect(classifyText("nha ve sinh sach se").topics).toContain("Vệ sinh");
    // từ đơn không dấu KHÔNG được đoán ("toi" có thể là tôi/tối, "dat" có thể là đặt/đắt)
    expect(classifyText("toi dat san").sentiment).toBe("neutral");
  });
});

describe("classifyTicket", () => {
  it.each([
    ["Bị trừ tiền hai lần", "Tôi bị trừ tiền hai lần cho đơn BK-ABC123", "PAYMENT", "URGENT"],
    ["Hoàn tiền chưa về", "Tôi hủy đơn hôm qua mà chưa nhận được tiền hoàn", "PAYMENT", "HIGH"],
    ["Quên mật khẩu", "Không đăng nhập được vào tài khoản", "ACCOUNT", "NORMAL"],
    ["Cơ sở lừa đảo", "Cơ sở này giả mạo hình ảnh", "REPORT_VIOLATION", "URGENT"],
    ["Đổi giờ chơi", "Cho mình đổi giờ đơn đặt sân sang 20h", "BOOKING", "NORMAL"],
    ["Góp ý", "Nên thêm chức năng lọc theo quận", "OTHER", "LOW"],
    ["Sân bẩn", "Mặt sân trơn và nhân viên thái độ khó chịu", "VENUE", "NORMAL"],
  ] as const)("%s → %s / %s", (subject, body, cat, pri) => {
    expect(classifyTicket(subject, body)).toMatchObject({ category: cat, priority: pri });
  });

  it("gõ không dấu vẫn nhận ra ý chính qua cụm từ", () => {
    expect(classifyTicket("hoan tien", "toi bi mat tien")).toMatchObject({ category: "PAYMENT", priority: "URGENT" });
    expect(classifyTicket("quen mat khau", "khong dang nhap duoc")).toMatchObject({ category: "ACCOUNT" });
  });

  it("văn bản không khớp quy tắc nào → OTHER/NORMAL, không bịa", () => {
    expect(classifyTicket("Xin chào", "abc xyz")).toEqual({ category: "OTHER", priority: "NORMAL", sentiment: "neutral" });
  });
});

describe("summarizeReviews", () => {
  it("đếm chủ đề thật theo nhóm tích cực/tiêu cực; đánh giá trung lập (3 sao, không cảm xúc) không tính", () => {
    const s = summarizeReviews([
      { rating: 5, aiSentiment: "positive", aiTopics: ["Vệ sinh", "Phục vụ"] },
      { rating: 4, aiSentiment: null, aiTopics: ["Vệ sinh"] },
      { rating: 1, aiSentiment: "negative", aiTopics: ["Ánh sáng"] },
      { rating: 3, aiSentiment: "neutral", aiTopics: ["Giá cả"] },
    ]);
    expect(s.total).toBe(4);
    expect(s.pros).toEqual([{ topic: "Vệ sinh", n: 2 }, { topic: "Phục vụ", n: 1 }]);
    expect(s.cons).toEqual([{ topic: "Ánh sáng", n: 1 }]);
  });
  it("không có dữ liệu → rỗng", () => {
    expect(summarizeReviews([])).toEqual({ pros: [], cons: [], total: 0 });
  });
});
