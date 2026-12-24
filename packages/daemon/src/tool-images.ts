import type { SessionEvent } from "@maalem/protocol";

const MAX_IMAGES = 8;
const IMAGE = /^image\/(png|jpeg|gif|webp|bmp|avif)$/;

/** The images the updates of one tool call carried (a screenshot, a picture the agent read), each once. */
export function toolImages(events: readonly SessionEvent[], toolCallId: string): { mime: string; data: string }[] {
  const found = new Map<string, { mime: string; data: string }>();
  for (const ev of events) {
    const update = ev.data as { toolCallId?: unknown; content?: unknown } | null;
    if (ev.kind !== "update" || update?.toolCallId !== toolCallId || !Array.isArray(update.content)) continue;
    for (const item of update.content as { content?: { type?: unknown; data?: unknown; mimeType?: unknown } }[]) {
      const c = item?.content;
      if (c?.type === "image" && typeof c.data === "string" && c.data && typeof c.mimeType === "string" && IMAGE.test(c.mimeType)) found.set(c.data, { mime: c.mimeType, data: c.data });
    }
  }
  return [...found.values()].slice(0, MAX_IMAGES);
}
