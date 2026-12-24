import type { PreviewState } from "@maalem/protocol";

/** The panels with something to show: not reported idle by the daemon, artifacts only once there are some, plus what the agent asked for. */
export const usefulPreviewKeys = (keys: string[], state: PreviewState | undefined, hasArtifacts: () => boolean): string[] =>
  keys.filter((k) => state?.shown.includes(k) || (!state?.hidden.includes(k) && (k !== "artifacts" || hasArtifacts())));
