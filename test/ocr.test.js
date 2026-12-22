import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "canvas";
import { preprocessOcrImage } from "../src/services/ocr.js";

test("preprocessOcrImage enlarges and normalizes a low-resolution receipt", async () => {
  const source = createCanvas(120, 60);
  const ctx = source.getContext("2d");
  ctx.fillStyle = "#aaa";
  ctx.fillRect(0, 0, 120, 60);
  ctx.fillStyle = "#555";
  ctx.fillRect(20, 25, 80, 4);

  const processed = await preprocessOcrImage(source.toBuffer("image/png"));
  const image = await loadImage(processed);

  assert.ok(image.width > 120);
  assert.ok(image.height > 60);
  const output = createCanvas(image.width, image.height);
  const outputCtx = output.getContext("2d");
  outputCtx.drawImage(image, 0, 0);
  const { data } = outputCtx.getImageData(0, 0, image.width, image.height);
  assert.equal(data[0], data[1]);
  assert.equal(data[1], data[2]);
  assert.equal(data[3], 255);
});
