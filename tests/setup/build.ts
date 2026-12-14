import { execFileSync } from "node:child_process";
export default function setup() {
  if (process.env.SKIP_WORKER_BUILD !== "1")
    execFileSync("npm", ["run", "cloud:build"], {
      stdio: "inherit",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    });
}
