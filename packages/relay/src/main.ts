import { configFromEnv } from "./config.js";
import { GithubOAuth } from "./github.js";
import { MongoStore } from "./mongo-store.js";
import { startRelayServer } from "./server.js";
import { MemoryStore, type RelayStore } from "./store.js";
import { startStunServer } from "./stun.js";

const config = configFromEnv();

let store: RelayStore;
if (config.mongoUri) {
  store = await MongoStore.connect(config.mongoUri, config.mongoDb);
  console.log("relay: MongoDB connected");
} else {
  store = new MemoryStore();
  console.warn("relay: no MONGODB_URI, accounts and daemons are kept in memory and lost at restart (for trying it out only)");
}

const server = startRelayServer({ config, store, github: new GithubOAuth({ clientId: config.github.clientId, clientSecret: config.github.clientSecret }) });
console.log(`relay: ${config.publicUrl} (listening on :${server.port})`);

const stun = config.stunPort ? await startStunServer(config.stunPort) : undefined;
if (stun) console.log(`relay: STUN on udp/${stun.port}`);
else console.log(`relay: built-in STUN off; peers are told to use ${config.ice.stun.join(", ") || "no STUN server"}`);

const stop = async () => {
  server.stop();
  stun?.stop();
  await store.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
