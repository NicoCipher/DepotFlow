import { execFileSync } from "node:child_process";
import { preflightAuthority, approvedAuthority } from "./authority.mjs";
try {
  const mode = process.argv[2];
  const head = execFileSync("git", ["rev-parse","HEAD"], {
    encoding:"utf8", stdio:["ignore","pipe","ignore"],
    env:{PATH:process.env.PATH, HOME:process.env.HOME},
  }).trim();
  if (mode === "preflight") preflightAuthority(process.env,head);
  else if (mode === "authorized") approvedAuthority(process.env,head);
  else throw new Error();
  console.log("Synthetic authority check passed.");
} catch {
  console.error("Synthetic authority refused.");
  process.exitCode=2;
}
