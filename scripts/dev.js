import { spawn } from "node:child_process";
import { resolve } from "node:path";

const projectRoot = resolve(".");
const server = spawn(process.execPath, ["server.js"], {
  cwd: projectRoot,
  stdio: "inherit",
});
let viteAlreadyRunning = false;
try {
  const response = await fetch("http://localhost:5173/");
  const html = response.ok ? await response.text() : "";
  viteAlreadyRunning = /<title>Wiki Wonders/i.test(html);
} catch {
  viteAlreadyRunning = false;
}
const children = [server];
if (viteAlreadyRunning) {
  console.log("Réutilisation de l’interface Wiki Wonders déjà ouverte sur le port 5173.");
} else {
  children.push(spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "localhost", "--port", "5173", "--strictPort", "--open"], {
    cwd: projectRoot,
    stdio: "inherit",
  }));
}

let shuttingDown = false;

function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 150);
}

for (const child of children) {
  child.on("error", (error) => {
    console.error("Unable to start the Wiki Wonders development service:", error);
    stop(1);
  });
  child.on("exit", (code) => {
    if (!shuttingDown && code !== 0) {
      console.error(`Wiki Wonders development service exited with code ${code}.`);
      stop(code || 1);
    }
  });
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
