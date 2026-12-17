/* Disposable fixture only. Never shipped in public/ or registered by DepotFlow. */
const title = "DepotFlow";
const body = "Open DepotFlow to see what needs attention.";
const signInProtectedPath = "/businesses";

self.addEventListener("push", (event) => {
  // Deliberately do not inspect or transfer payload fields to the lock screen.
  event.waitUntil(self.registration.showNotification(title, { body }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(signInProtectedPath, self.location.origin);
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      // User-supplied data cannot choose a destination or an account.
      if (client.url === target.href) {
        try {
          await client.focus();
          return;
        } catch {
          // An existing tab may disappear while its notification is tapped.
        }
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
