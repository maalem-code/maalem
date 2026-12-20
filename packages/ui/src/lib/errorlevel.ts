import type { ErrorCode } from "@maalem/protocol";

/** How loudly a server error is shown: what the person can fix or retry is a warning, the rest (not found, invalid, unexpected) an error. */
export const errorLevel = (code: ErrorCode | undefined): "warning" | "error" => (code === "forbidden" || code === "conflict" || code === "limit" ? "warning" : "error");
