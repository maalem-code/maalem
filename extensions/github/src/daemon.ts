import { createForgeExtension } from "@maalem/ext-forge";
import { githubAdapter } from "./adapter.js";

export default createForgeExtension({
  id: "github",
  name: "GitHub",
  version: "0.1.0",
  description: "Pull requests of the workspace repositories hosted on GitHub: follow, comment (also on lines), review, approve, merge. Uses the gh CLI of the daemon's machine.",
  adapter: githubAdapter(),
});
