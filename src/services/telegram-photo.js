import http from "node:http";
import https from "node:https";
import { randomBytes } from "node:crypto";

// Telegraf's multipart stream can stall before completing an upload. Send a
// bounded multipart body directly and never include the token in errors.
export async function uploadVoucherPreview(api, chatId, image, caption) {
  return uploadMedia(api, chatId, image, { method: 'sendPhoto', fieldName: 'photo', filename: 'voucher.jpg', mime: 'image/jpeg', caption });
}

export async function uploadRoutineSticker(api, chatId, image) {
  return uploadMedia(api, chatId, image, { method: 'sendSticker', fieldName: 'sticker', filename: 'sticker.png', mime: 'image/png' });
}

async function uploadMedia(api, chatId, image, { method, fieldName, filename, mime, caption }) {
  const token = api?.token;
  if (!token || !Buffer.isBuffer(image)) throw new Error("Unggahan foto tidak siap");
  const root = api.options?.apiRoot || "https://api.telegram.org";
  const url = new URL(`./bot${token}/${method}`, root.endsWith("/") ? root : `${root}/`);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Tujuan Telegram tidak valid");
  const boundary = `nerissa-${randomBytes(16).toString("hex")}`;
  const field = (name, value) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  const body = Buffer.concat([
    field("chat_id", String(chatId)), ...(caption === undefined ? [] : [field("caption", caption)]),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
    image, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return await new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(url, { method: "POST", family: 4, headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": body.length }, timeout: 30000 }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => { size += chunk.length; if (size <= 100000) chunks.push(chunk); else res.destroy(); });
      res.on("error", () => reject(new Error("Respons Telegram gagal dibaca")));
      res.on("end", () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (data.ok && data.result) return resolve(data.result);
          const error = new Error("Telegram menolak foto");
          error.response = { error_code: Number(data.error_code) || res.statusCode };
          reject(error);
        } catch { reject(new Error("Respons Telegram tidak valid")); }
      });
    });
    req.on("timeout", () => { const error = new Error("Waktu unggah habis"); error.code = "ETIMEDOUT"; req.destroy(error); });
    req.on("error", (error) => { const safe = new Error("Koneksi unggah foto gagal"); safe.code = error.code; reject(safe); });
    req.end(body);
  });
}
