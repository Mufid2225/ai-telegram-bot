import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { Telegram } from "telegraf";
import { uploadVoucherPreview, uploadRoutineSticker } from "../src/services/telegram-photo.js";

test('sticker upload uses sendSticker and sends a complete PNG body', async (t) => {
  let path, body;
  const server = http.createServer((req, res) => {
    path = req.url;
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => { body = Buffer.concat(chunks); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, result: { message_id: 1 } })); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const api = new Telegram('0:dummy', { apiRoot: `http://127.0.0.1:${server.address().port}` });
  const png = Buffer.from('sticker-example');
  await uploadRoutineSticker(api, '123', png);
  assert.match(path, /\/sendSticker$/);
  assert.ok(body.includes(png));
  assert.ok(body.includes(Buffer.from('name="sticker"')));
});

test("photo upload completes multipart request and returns Telegram file ID", async (t) => {
  let received;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received = { headers: req.headers, body: Buffer.concat(chunks) };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result: { photo: [{ file_id: "file-id" }] } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const api = new Telegram("0:dummy", { apiRoot: `http://127.0.0.1:${server.address().port}` });
  const image = Buffer.alloc(225000, 42);
  const result = await uploadVoucherPreview(api, "123", image, "caption test");
  assert.equal(result.photo[0].file_id, "file-id");
  assert.equal(Number(received.headers["content-length"]), received.body.length);
  assert.ok(received.body.includes(image));
  assert.ok(received.body.includes(Buffer.from("caption test")));
});
