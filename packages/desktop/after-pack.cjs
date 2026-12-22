// electron-builder never copies a folder named node_modules through extraResources, so the adapter's
// dependencies (stage/<arch>/daemon/node_modules) are put into resources/daemon here.
const { cpSync } = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  const resources =
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const arch = { 1: "x64", 3: "arm64" }[context.arch]; // electron-builder's Arch
  if (!arch) throw new Error(`architecture ${context.arch} is not staged`);
  cpSync(path.join(__dirname, "stage", arch, "daemon", "node_modules"), path.join(resources, "daemon", "node_modules"), { recursive: true });
};
