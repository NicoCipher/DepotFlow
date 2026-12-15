import { PHONE_ALERT_SCOPE } from "@/domain/phone-alert-enrollment";
import { resolvePhoneEnrollment } from "@/lib/phone-alerts/enrollment-authority";

const worker=String.raw`self.addEventListener("push", event => {
  event.waitUntil(self.registration.showNotification("DepotFlow", {
    body: "Open DepotFlow to see what needs attention."
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("/businesses", self.location.origin);
    for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (client.url !== target.href) continue;
      try { await client.focus(); return; } catch {}
    }
    await self.clients.openWindow(target.href);
  })());
});
`;

export async function GET(){
  const allowed=await resolvePhoneEnrollment("worker");
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  if(!allowed)return new Response(null,{status:404,headers});
  return new Response(worker,{headers:{...headers,
    "Content-Type":"text/javascript; charset=utf-8","Service-Worker-Allowed":PHONE_ALERT_SCOPE}});
}
