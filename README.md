# 📺 LG TV Remote — Android App (Expo / React Native)

Control your LG webOS Smart TV directly from your phone. **No PC server
needed** — the app connects straight to the TV over your Wi-Fi network
(WebSocket SSAP, `ws://<tv-ip>:3000`), with the same modern glass design
and functionality as the web remote.

## Requirements

- Node.js 18+ on your computer (for running the dev server)
- **Expo Go** app on your Android phone (Play Store)
- LG Smart TV (webOS) and phone on the **same Wi-Fi network**

## Run it (first time)

```bash
# 1. Go into the project folder
cd lg-tv-remote-app

# 2. Install dependencies
npm install

# 3. Start the dev server
npx expo start
```

Then open **Expo Go** on your phone and scan the QR code shown in the
terminal. The app will load on your phone.

> Phone and computer must be on the same Wi-Fi for Expo Go to load the
> app. If the QR scan fails, try `npx expo start --tunnel`.

## Connect to your TV

1. Find your TV's IP address:
   **TV Settings → Network → Wi-Fi Connection → Advanced Settings**
2. Type the IP into the app (e.g. `192.168.1.10`) and tap **Connect**.
3. A pairing prompt appears on the TV screen — choose **Allow**.
   This only happens once: the pairing key and IP are saved on the
   phone, and the app auto-connects next time you open it.

## Controls

Power off · Home / Back / Menu / Exit · circular D-pad with OK
(press-and-hold repeats) · Volume rocker + slider + mute · Channel
rocker · Input switcher · Media (rewind / play / pause / stop /
fast-forward) · Apps (Netflix, YouTube, Prime, Disney+, Apple TV,
Hotstar, Spotify, Browser) · Colour buttons (Red/Green/Yellow/Blue).

## Known limitations (v1)

- **No network Scan button.** Expo Go doesn't include the UDP module
  SSDP discovery needs, so the TV IP is entered manually the first
  time (after that it's remembered and auto-connects). A dev build /
  APK can add scanning later.
- **Plain `ws://` on port 3000 only.** Some newer LG firmware versions
  only accept secure `wss://` on port 3001 with a self-signed
  certificate; those TVs may not connect in v1.
- **Power ON is not included** (that needs Wake-on-LAN). If the TV is
  off, turn it on with the physical remote first.
- The app must be on the same Wi-Fi as the TV — it cannot control the
  TV over mobile data / from outside the house.

## Build an APK later (optional)

With an Expo account you can build an installable APK via EAS:

```bash
npm install -g eas-cli
eas build -p android --profile preview
```

## Project structure

```
App.js          Single-screen remote UI (glass design, same as web)
src/lgtv.js     Direct SSAP client: pairing, requests, pointer socket
src/theme.js    Colours / design tokens
app.json        Expo config (Android package, cleartext LAN traffic)
```
