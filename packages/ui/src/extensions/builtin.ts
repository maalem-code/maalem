import type { UiExtension } from "@maalem/ext-api";
import android from "@maalem/ext-android/ui";
import terminal from "@maalem/ext-terminal/ui";
import vm from "@maalem/ext-vm/ui";
import git from "@maalem/ext-git/ui";
import github from "@maalem/ext-github/ui";
import gitlab from "@maalem/ext-gitlab/ui";

/** UI halves of the built-in extensions, by id. An extension with no UI half (an agent, say) is simply absent. */
export const BUILTIN_UI: Record<string, UiExtension> = { [android.id]: android, [terminal.id]: terminal, [vm.id]: vm, [git.id]: git, [github.id]: github, [gitlab.id]: gitlab };
