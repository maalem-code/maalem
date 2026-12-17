// Daemon half: runs inside the daemon process, so it can do anything the daemon can. Only install code you trust.
export default {
  id: "hello",
  name: "Hello (example)",
  version: "1.0.0",
  activate(ctx) {
    ctx.log("hello extension active");
    return {
      handlers: {
        // { t: "ext", ext: "hello", type: "greet", data: { name } } from the UI
        greet(data, req) {
          const name = typeof data?.name === "string" ? data.name.slice(0, 40) : "world";
          req.reply("greeting", { text: `Hello ${name}, from the daemon (you are ${req.user.name}).`, at: Date.now() });
        },
      },
    };
  },
};
