# Unsubscribe Radar v0.1

Gmail newsletters you never open, ranked. One click unsubscribes and archives the backlog.

## One-time setup (~5 min, needed because it uses the Gmail API with your own OAuth client)
1. `chrome://extensions` → Developer mode → **Load unpacked** → pick this folder. Copy the extension **ID**.
2. https://console.cloud.google.com → create a project → **APIs & Services → Library** → enable **Gmail API**.
3. **OAuth consent screen** → External → fill app name + your email → add yourself under **Test users**.
4. **Credentials → Create credentials → OAuth client ID** → type **Chrome extension** → paste the extension ID.
5. Copy the client ID into `manifest.json` → `oauth2.client_id`. Reload the extension.
6. Click the toolbar icon → **Scan inbox** → approve the Google sign-in (it'll warn the app is unverified; that's your own app).

## How it works
- Reads only headers (From, List-Unsubscribe) + read/unread labels of recent mail. Never bodies.
- Only senders with a `List-Unsubscribe` header are shown (real mailing lists, not people).
- Unsubscribe order: RFC 8058 one-click POST → unsubscribe email via your Gmail → opens the link in a background tab for you to finish.
- Archive = removes INBOX label from every email from that sender (any age). Nothing is deleted.
- Scopes: `gmail.modify` (archive) and `gmail.send` (mailto unsubscribes).
