import { spawn } from "node:child_process";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const children = new Set();
let stopping = false;

function start(label, workspace, port, extraEnv) {
  const child = spawn(npm, ["run", "dev", "-w", workspace], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      VITE_COMPOSED_WEB_DEV: "true",
      [port.key]: String(port.value),
      ...extraEnv,
    },
    stdio: "inherit",
  });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`${label} dev server exited (${signal ?? code ?? 0}); stopping the composed web loop.`);
      shutdown(code ?? 0);
    }
  });
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 2_000).unref();
  process.exitCode = code;
}

process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

console.log("Starting composed Datacenter Tycoon web dev: 3D / on :5173, 2D /2d/ proxied on one origin.");
start("2D", "@datacenter-tycoon/web", { key: "WEB2D_DEV_PORT", value: 5174 }, { WEB2D_BASE: "/2d/" });
start("3D", "@datacenter-tycoon/web-3d", { key: "WEB3D_DEV_PORT", value: 5173 }, {});
