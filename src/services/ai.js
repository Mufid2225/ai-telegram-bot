import { clipped, estimateTokens } from './chat-context.js';
import { formatAIHttpError, formatAINetworkError, redactSecrets } from "../utils/errors.js";

export function stripMarkdown(text) {
  return text.replace(/\*{1,2}([^*]*)\*{1,2}/g, "$1").replace(/`{1,3}([^`]*)`{1,3}/g, "$1");
}

function parseSseContent(raw) {
  let content = "";
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    try { content += JSON.parse(line.slice(6)).choices?.[0]?.delta?.content ?? ""; } catch {}
  }
  return content;
}

async function fetchWithRetry(config, fetchImpl, payload, ctx, { timeoutMs = 30000, maxAttempts = 3, deadline = Infinity } = {}) {
  for (let retry = 0; retry < maxAttempts; retry++) {
    try { await ctx?.telegram?.sendChatAction(ctx.chat.id, "typing"); } catch {}
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { errorReply: "⏳ Batas waktu tercapai." };
    let resp;
    try {
      resp = await fetchImpl(`${config.routerBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.routerApiKey}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
      });
    } catch (error) {
      if (retry < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (retry + 1)));
        continue;
      }
      return { errorReply: formatAINetworkError(error) };
    }

    if ((resp.status === 429 || resp.status === 503) && retry < maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 2500 * (retry + 1)));
      continue;
    }
    const raw = await resp.text().catch(() => "");
    if (!resp.ok) return { errorReply: formatAIHttpError(resp.status, raw) };
    if (!raw.trim()) continue;
    try {
      return { data: JSON.parse(raw) };
    } catch {
      const content = parseSseContent(raw);
      return { textReply: content || "Maaf, respon AI kosong. Coba ulangi sebentar lagi ya." };
    }
  }
  return { errorReply: "⏳ AI sedang sibuk dan belum merespons setelah beberapa percobaan. Coba lagi sebentar ya." };
}

async function runToolCall(tc, executeTool, toolContext) {
  let args = {};
  try {
    args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
  } catch (err) {
    return `Error: argumen tool bukan JSON valid (${err.message}).`;
  }
  try {
    const out = await executeTool(tc.function?.name, args, toolContext);
    return typeof out === "string" ? out : JSON.stringify(out);
  } catch (err) {
    return `Error: ${redactSecrets(err.message)}`;
  }
}

export function createAIService(config, fetchImpl = fetch) {
  return async function callAI(messages, ctx, options = {}) {
    const hasTools = Boolean(options.tools?.length && typeof options.executeTool === "function");
    const maxSteps = options.maxSteps ?? 6;
    const conversation = [...messages];
    const deadline = Date.now() + (options.deadlineMs ?? 120000);

    function timedOut() {
      if (options.strict) throw Error("Batas waktu");
      return "⏳ Batas waktu tercapai. Periksa hasil yang sudah muncul sebelum mencoba lagi.";
    }

    for (let step = 0; step < (hasTools ? maxSteps : 1); step++) {
      const payload = { model: config.routerModel, messages: conversation, stream: false };
      if (hasTools) payload.tools = options.tools;

      const estimated = estimateTokens(JSON.stringify(payload));
      options.onUsage?.({ step, estimated });
      if (estimated > 32000) {
        if (options.strict) throw Error("Batas konteks");
        return "⚠️ Konteks terlalu besar. Pilih rentang data yang lebih kecil agar hasilnya akurat.";
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return timedOut();
      const attempts = Math.min(options.maxAttempts ?? 3, Math.max(1, Math.floor(remaining / 32000)));
      const res = await fetchWithRetry(config, fetchImpl, payload, ctx, {
        ...options, deadline, maxAttempts:attempts, timeoutMs:Math.min(options.timeoutMs ?? 30000, Math.ceil(remaining / attempts))
      });
      if (Date.now() >= deadline) return timedOut();
      if (options.strict && res.errorReply) throw Error("AI tidak tersedia");
      if (res.errorReply) return res.errorReply;
      if (res.textReply !== undefined) return options.structured ? res.textReply : stripMarkdown(res.textReply);

      if (res.data?.usage) options.onUsage?.({ step, actual:res.data.usage });
      const message = res.data?.choices?.[0]?.message;
      if (hasTools && message?.tool_calls?.length) {
        conversation.push(message);
        for (const tc of message.tool_calls) {
          if (Date.now() >= deadline) return timedOut();
          const output = await runToolCall(tc, options.executeTool, options.toolContext);
          if (options.toolContext?.forgotFact) return output;
          conversation.push({ role: "tool", tool_call_id: tc.id, content: clipped(output, 1800) });
          const kind = options.toolContext?.pendingAction?.kind;
          if (kind) return options.toolContext.pendingAction.summaryText || output;
        }
        continue;
      }

      const content = message?.content;
      if (typeof content !== 'string' || !content.trim()) return "Maaf, respon AI kosong. Coba tanyakan dengan kalimat lain ya.";
      return options.structured ? content : stripMarkdown(content);
    }

    return "⚠️ Permintaan memicu terlalu banyak langkah (batas langkah tercapai). Coba pecah pertanyaannya jadi lebih singkat ya.";
  };
}
