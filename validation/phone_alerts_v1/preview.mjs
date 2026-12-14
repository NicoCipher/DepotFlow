import { createPhoneAlertsPreview } from "./controller.mjs";

const ownerId = "70000000-0000-4000-8000-000000000001";
const depotId = "70000000-0000-4000-8000-000000000002";
const labels = {
  "unavailable": "Phone alerts aren’t available yet.",
  "not-enabled": "Not enabled in this preview.",
  "enabled": "Enabled in the simulation only. This phone is not subscribed.",
  "off": "Off in the simulation. No phone notifications were changed.",
  "off-for-depot": "Off for this simulated depot. Another depot still uses this device.",
  "unsupported": "This simulated browser can’t receive phone alerts.",
  "blocked": "Notifications are blocked. Check the browser’s site permissions to try again.",
  "owner-required": "A verified active depot owner is required.",
  "tap-again": "Tap again when the browser is ready.",
  "other-binding": "This simulated device is already linked elsewhere. No alert setting was changed.",
  "uncertain": "Could not confirm the alert setting. No alert was sent.",
  "busy": "Checking phone alerts…",
};

const scenario = document.querySelector("#scenario");
const status = document.querySelector("#state");
const enable = document.querySelector("#enable");
const disable = document.querySelector("#disable");

function simulation(kind) {
  let worker = null;
  let handle = null;
  let enrolled = null;
  let nextBinding = 51;
  let permission = kind === "denied" ? "denied" : "default";
  return createPhoneAlertsPreview({
    scope: { ownerId, depotId }, ready: true, mode: "simulation",
    verifyOwner: async () => ({ ownerId, depotId, memberKind: "owner", businessStatus: "active" }),
    device: {
      getCapabilities: () => ({ secure: true, notifications: true, serviceWorker: true, push: kind !== "unsupported" }),
      isGestureActive: () => true, // Simulates capability after an actual click.
      getPermission: () => permission,
      requestPermission: async () => { permission = "granted"; return permission; },
      getWorker: async () => worker,
      prepareWorker: async (workerPath, scopePath) => {
        worker = {
          workerPath, scopePath, active: true,
          getSubscription: async () => handle,
          subscribe: async () => {
            handle = {
              bindingId: "70000000-0000-4000-8000-" + String(nextBinding++).padStart(12, "0"),
              unsubscribe: async () => { handle = null; return true; },
            };
            return handle;
          },
        };
        return worker;
      },
    },
    enrollment: {
      owns: async (_scope, value) => enrolled === value.bindingId,
      enroll: async (_scope, value) => { enrolled = value.bindingId; return true; },
      revoke: async (_scope, value) => {
        if (enrolled !== value.bindingId) return "unconfirmed";
        enrolled = null;
        return "last";
      },
      withNoRemainingBindings: async (_bindingId, block) => enrolled === null && await block(),
    },
  });
}

let panel = simulation(scenario.value);
scenario.addEventListener("change", () => {
  panel = simulation(scenario.value);
  status.textContent = labels[panel.state()];
});

async function handle(action, gesture) {
  enable.disabled = disable.disabled = scenario.disabled = true;
  status.textContent = labels.busy;
  try {
    status.textContent = labels[await panel.perform(action, gesture)] ?? labels.uncertain;
  } finally {
    enable.disabled = disable.disabled = scenario.disabled = false;
  }
}
enable.addEventListener("click", (event) => void handle("enable", event.isTrusted));
disable.addEventListener("click", (event) => void handle("disable", event.isTrusted));
