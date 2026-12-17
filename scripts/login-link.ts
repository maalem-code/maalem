// Prints the sign-in link of the first administrator (the token the daemon wrote at first start).
// usage: bun scripts/login-link.ts   (MAALEM_DATA and PORT are honoured, like the daemon)
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = process.env.MAALEM_DATA ?? path.join(os.homedir(), ".maalem");
const file = path.join(dir, "owner.token");
if (!existsSync(file)) {
  console.error(`No ${file}.\nEither the daemon never started with this data folder, or the owner token was rotated or revoked (the file is removed then).\nAsk an admin for a new token from the Team page.`);
  process.exit(1);
}
console.log(`http://127.0.0.1:${process.env.PORT ?? 4317}/#token=${readFileSync(file, "utf8").trim()}`);
