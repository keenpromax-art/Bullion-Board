import { NextRequest, NextResponse } from "next/server";
import { AiError, AI_DOWN, askModels } from "@/lib/aiServer";
import type { ChatMessage } from "@/lib/ai";

// Server-side OpenRouter proxy. The browser sends its own key per request (kept
// in localStorage) or leaves it out and uses the server's.

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  let body: { messages?: ChatMessage[]; model?: string; apiKey?: string; stream?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const a = await askModels({
      apiKey: body.apiKey, model: body.model, messages: body.messages ?? [], stream: body.stream === true,
      // House decoding defaults: factual, with room for a full Q&A answer.
      temperature: 0.4, maxTokens: 1400,
      origin: req.headers.get("origin"), signal: req.signal,
    });
    if (a.stream) {
      return new Response(a.stream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "x-ai-model": a.model },
      });
    }
    return NextResponse.json({ text: a.text, model: a.model });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof AiError ? e.message : AI_DOWN }, { status: e instanceof AiError ? e.status : 502 });
  }
}
