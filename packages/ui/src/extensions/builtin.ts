import type { UiExtension } from "@maalem/ext-api";
import android from "@maalem/ext-android/ui";
import git from "@maalem/ext-git/ui";

/** UI halves of the built-in extensions, by id. An extension with no UI half (an agent, say) is simply absent. */
export const BUILTIN_UI: Record<string, UiExtension> = { [android.id]: android, [git.id]: git };
