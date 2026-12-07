import { createHash, createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Máy chủ S3 giả (path-style) CHỈ cho test. Điểm quan trọng: nó KIỂM TRA CHỮ KÝ AWS SigV4 theo đặc tả bằng mã riêng,
 * độc lập với đoạn mã ký của SDK — nên nếu cấu hình khóa/vùng/endpoint của driver sai, yêu cầu bị từ chối 403 như S3 thật.
 * Không thay thế được việc thử với S3/R2 thật (cách tính phí, quyền IAM, giới hạn riêng của từng nhà cung cấp).
 */
export interface FakeS3Options {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

export interface RecordedRequest {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  signatureOk: boolean;
}

const sha256hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();

function verifySigV4(req: http.IncomingMessage, body: Buffer, o: FakeS3Options): boolean {
  const auth = req.headers.authorization ?? "";
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m) return false;
  const [, accessKey, date, region, signedHeaders, signature] = m as unknown as [string, string, string, string, string, string];
  if (accessKey !== o.accessKeyId || region !== o.region) return false;
  const amzDate = String(req.headers["x-amz-date"] ?? "");
  if (!amzDate.startsWith(date)) return false;

  const payloadHash = String(req.headers["x-amz-content-sha256"] ?? "");
  // Nếu ký cả nội dung thì băm phải khớp thân yêu cầu thật (chống lệch/hỏng dữ liệu trên đường truyền)
  if (payloadHash !== "UNSIGNED-PAYLOAD" && payloadHash !== sha256hex(body)) return false;

  const url = new URL(req.url ?? "/", "http://x");
  const query = [...url.searchParams.entries()]
    .map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const names = signedHeaders.split(";");
  const canonicalHeaders = names.map((n) => `${n}:${String(req.headers[n] ?? "").trim().replace(/\s+/g, " ")}\n`).join("");
  const canonicalRequest = [req.method, url.pathname, query, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${o.secretAccessKey}`, date), region), "s3"), "aws4_request");
  return createHmac("sha256", kSigning).update(stringToSign).digest("hex") === signature;
}

const xmlError = (code: string, message: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`;

export async function startFakeS3(o: FakeS3Options) {
  const objects = new Map<string, { body: Buffer; contentType: string; headers: http.IncomingHttpHeaders }>();
  const requests: RecordedRequest[] = [];
  /** Đặt để ép máy chủ trả lỗi cho mọi yêu cầu kế tiếp (mô phỏng sự cố nhà cung cấp). */
  const fault: { status: number | null; code: string } = { status: null, code: "InternalError" };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const signatureOk = verifySigV4(req, body, o);
      const url = new URL(req.url ?? "/", "http://x");
      requests.push({ method: req.method ?? "", path: url.pathname, headers: req.headers, body, signatureOk });
      const send = (status: number, payload: string | Buffer = "", headers: Record<string, string> = {}) => {
        res.writeHead(status, headers);
        res.end(payload);
      };
      if (fault.status) return send(fault.status, xmlError(fault.code, "fault"), { "Content-Type": "application/xml" });
      if (!signatureOk) return send(403, xmlError("SignatureDoesNotMatch", "bad signature"), { "Content-Type": "application/xml" });

      const prefix = `/${o.bucket}/`;
      if (!url.pathname.startsWith(prefix)) return send(404, xmlError("NoSuchBucket", "no bucket"), { "Content-Type": "application/xml" });
      const key = decodeURIComponent(url.pathname.slice(prefix.length));
      if (req.method === "PUT") {
        objects.set(key, { body, contentType: String(req.headers["content-type"] ?? ""), headers: req.headers });
        return send(200, "", { ETag: `"${sha256hex(body).slice(0, 32)}"` });
      }
      if (req.method === "GET") {
        const obj = objects.get(key);
        if (!obj) return send(404, xmlError("NoSuchKey", "The specified key does not exist."), { "Content-Type": "application/xml" });
        return send(200, obj.body, { "Content-Type": obj.contentType, "Content-Length": String(obj.body.length) });
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        return send(204);
      }
      return send(405);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    objects,
    requests,
    fault,
    reset() {
      objects.clear();
      requests.length = 0;
      fault.status = null;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
