# BuzzerTogether

[![CI](https://github.com/Jahiel/BuzzerTogether/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Jahiel/BuzzerTogether/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/Jahiel/BuzzerTogether?filename=BuzzerTogether%2Fpackage.json&label=version)](#versioning)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)
![Expo SDK 58](https://img.shields.io/badge/Expo_SDK-58-000020.svg)
![Platforms: Android and iOS](https://img.shields.io/badge/platforms-Android_%7C_iOS-lightgrey.svg)

A React Native mobile app that turns the phones in the room into game-show buzzers. One person hosts and reads the questions, everyone else races to buzz first. Free, no account, and it runs on your own computer.

<p align="center">
  <img src="docs/screenshots/home.png" width="30%" alt="Home screen: nickname, create a session, join with a code">
  <img src="docs/screenshots/player-buzz.png" width="30%" alt="Player screen: the big red BUZZ! button, the score and the scoreboard">
  <img src="docs/screenshots/host-judge.png" width="30%" alt="Host screen: Alex buzzed first, with the Correct and Wrong buttons">
</p>

## Table of contents

- [Overview](#overview)
- [Screenshots](#screenshots)
- [Features](#features)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Usage](#usage)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [Known limits](#known-limits)
- [Troubleshooting](#troubleshooting)
- [Deploying the server](#deploying-the-server)
- [Versioning](#versioning)
- [Contributing](#contributing)
- [License](#license)

## Overview

**BuzzerTogether** is a mobile app for taking part in interactive, real-time game sessions. Ideal for quizzes with friends, trivia games or just having fun together, BuzzerTogether turns your smartphone into a connected buzzer.

## Screenshots

| The host gets a code to share | The first player to buzz answers | Everyone sees the final scores |
| :---: | :---: | :---: |
| <img src="docs/screenshots/host-ready.png" width="240" alt="Host screen: session code, Open buzzers button and scoreboard"> | <img src="docs/screenshots/player-first.png" width="240" alt="Player screen after buzzing first: a yellow YOU! button"> | <img src="docs/screenshots/game-over.png" width="240" alt="Game over screen: the winner and the final scores"> |

Captured from a real game in the browser preview; fonts and spacing differ slightly on a phone.

## Features

- **Quick connection**: create or join a game session instantly. No account, just a nickname.
- **Real-time buzzer**: press the buzzer to answer questions live.
- **Felt and heard**: a player's phone vibrates when the buzzers open and when they buzz first; the host's phone vibrates and sounds a buzzer. The sound follows the phone's silent switch and volume.
- **Rankings**: see the scores of all participants in real time.
- **Fair by design**: the server decides who was first, so two phones can never both be first.
- **Survives real life**: a phone that sleeps, loses the Wi-Fi or restarts the app gets its seat and score back.
- **Private**: you run the server, games live in its memory only, and the phone stores just your nickname and your seat in the current game.
- **Cross-platform**: works on Android and iOS.

## How it works

- The app (`BuzzerTogether/`, Expo SDK 58) talks through socket.io-client to a small Node.js + Socket.IO server (`server/`) that you run yourself. No account or API key needed.
- The host creates a session and gets a 4-character code; players join with that code and a nickname. The host is the quiz master: they read the questions out loud and judge the answers, but do not buzz.
- The server is the only source of truth. It decides who buzzed first (the first buzz to reach it wins), keeps the scores and sends the room's state to every phone after each change.
- Sessions live in the server's memory: restarting the server ends every session.

One round, from question to point:

```mermaid
sequenceDiagram
    participant H as Host phone
    participant S as Server
    participant P as Player phones
    H->>S: Open buzzers
    S-->>P: Buzzers are open
    P->>S: Buzz (first to arrive wins)
    S-->>H: Alex buzzed first
    S-->>P: Alex buzzed first
    alt Correct
        H->>S: Correct
        S-->>P: Alex +1, round closed
    else Wrong
        H->>S: Wrong
        S-->>P: Alex sits out, buzzers reopen
    end
```

| Part | Built with |
| --- | --- |
| App | Expo SDK 58, React Native 0.88, React 19, socket.io-client |
| Server | Node.js, Socket.IO 4 |
| Tests | Jest (app), Node's built-in test runner (server) |

The game holds up to 50 players per session. The host is not counted.

## Requirements

- [Node.js](https://nodejs.org/) `^22.13.0 || ^24.3.0 || >=26.0.0`, with npm. The Expo CLI comes with the project: no global install.
- [Expo Go](https://expo.dev/go) for Expo SDK 58 on each phone (Android or iOS). An Android emulator or the iOS Simulator also works.
- The computer and every phone on the same Wi-Fi network.

## Getting started

```bash
git clone <repository-url> buzzertogether
cd buzzertogether
```

Terminal 1, the server:

```bash
cd server
npm ci
npm start
```

Terminal 2, the app, from the repository root:

```bash
cd BuzzerTogether
npm ci
npm start
```

`npm ci` installs the exact versions in `package-lock.json` and never rewrites it. Use `npm install` only to add or update a dependency.

On Windows, the first `npm start` can open a firewall prompt: allow Node.js for the network profile your Wi-Fi uses (see [Expo Go can't load the project](#expo-go-cant-load-the-project)).

Scan the QR code with Expo Go (Android) or the Camera app (iOS). In development the app finds the server on its own; see [Configuration](#configuration) for other setups.

## Configuration

### App

`EXPO_PUBLIC_SOCKET_SERVER_URL` is the game server URL, starting with `http://` or `https://` and with no path, for example `http://192.168.1.20:3000`. To set it, copy `BuzzerTogether/.env.example` to `BuzzerTogether/.env` (git-ignored) and uncomment the variable.

- Optional in development: when it is unset, the app derives `http://<your computer>:3000` from the address of the Expo dev server.
- Required when Expo runs with `--tunnel` (`npm start -- --tunnel`): the dev server address is then the tunnel, not your computer. The tunnel needs an Expo account: run `npx expo login` first. With the phone on the same Wi-Fi, use `http://<computer-ip>:3000`.
- Required for release builds, where it must be an `https://` URL (see [Deploying the server](#deploying-the-server)). EAS Build does not upload the git-ignored `.env`: set the variable as an EAS environment variable or in the `env` of the build profile in `eas.json`.
- A "No valid game server address" banner on the home screen means the value is not an `http://` or `https://` URL without a path, or that a release build has none.
- Expo only exposes variables prefixed with `EXPO_PUBLIC_` to the app code.

`<computer-ip>` is the computer's LAN IP, shown in the `exp://` line that `npm start` prints under the QR code (except with `--tunnel`), or by `ipconfig` on Windows (IPv4 Address of the Wi-Fi adapter), `ipconfig getifaddr en0` on macOS and `hostname -I` on Linux.

### Server

`PORT` (default `3000`) is the port the server listens on, for example `PORT=4000 npm start` (PowerShell: `$env:PORT=4000; npm start`). If you change it, set `EXPO_PUBLIC_SOCKET_SERVER_URL` in the app to the new port too. If another program already uses the port, the server exits with a message saying so.

## Usage

0. **Set up the room**: start the server and the app (see [Getting started](#getting-started)), with every phone on the same Wi-Fi and BuzzerTogether open in Expo Go.
1. **Create a session**: launch the app, enter your nickname (1 to 20 visible characters; emoji are fine, but one can count as several) and tap "Create a session". You are the host: give the 4-character code on your screen to the players.
2. **Join a session**: enter your nickname and the session code the host gave you, then tap "Join".
3. **Buzz**: the host reads a question out loud and taps "Open buzzers". Press the big "BUZZ!" button to answer before the other players. Do not tap too early: a tap made before the buzzers open blocks your buzzer for 0.75 seconds.
4. **Judge**: the host taps "Correct +1" (one point, the question ends) or "Wrong" (that player sits out the rest of the question and the buzzers reopen for the others). "Close buzzers" ends the question with no points, for example when nobody knows the answer. To correct a score at any time, tap the player in the scoreboard, then "-1 point" or "+1 point"; tap the player again to close the buttons. The "Remove" button there takes the player out of the game, even offline, and frees their nickname.
5. **Play again**: while the buzzers are closed and someone has points, the host can tap "New game" to set every score back to 0. The session code and the players stay the same.
6. **End the session**: the host taps "End session" and every connected phone shows the final scoreboard. If the host's phone is offline at that moment, players see the final scores when the 10-minute grace period runs out.

A phone that goes to sleep, drops off the Wi-Fi or restarts the app appears offline to the others within about 20 seconds, and gets its seat and score back when it reconnects. Reopened mid-game, the app shows "Rejoining session `<code>`..." and a "Leave game" button until its seat is back. If the host stays offline for more than 10 minutes, the session ends.

## Scripts

### App (`BuzzerTogether/`)

| Script | Description |
| --- | --- |
| `npm start` | Starts the app in development mode: Expo dev server and QR code. |
| `npm run android` | Starts the app on an Android emulator or a connected Android device. |
| `npm run ios` | Starts the app on the iOS Simulator (macOS only). |
| `npm run web` | Browser preview, for development only. The supported platforms are Android and iOS. |
| `npm test` | Runs the unit tests (Jest). |
| `npm run lint` | Checks the code against the style rules (ESLint). |

### Server (`server/`)

| Script | Description |
| --- | --- |
| `npm start` | Starts the server. |
| `npm run dev` | Starts the server and restarts it when a file changes. |
| `npm test` | Runs the unit and integration tests. |

## Project structure

```text
buzzertogether/
  BuzzerTogether/    Expo app
    App.js           loads the font, then shows the home screen or the game room
    components/      buttons, input field, buzzer, scoreboard, banner
    context/         SessionContext: socket connection and session state
    screens/         HomeScreen, GameRoomScreen
    utils/           server URL, protocol, theme, small helpers
    assets/          logo, app icons, Inter font, buzzer sound
    .env.example
  server/            Node.js + Socket.IO server
    src/             index.js (entry point), server.js (HTTP and Socket.IO), sessions.js (game rules), protocol.js
    test/
  docs/screenshots/  images in this README
```

There are no `android/` or `ios/` folders: the app uses Expo's Continuous Native Generation (`npx expo prebuild` creates them), and they are git-ignored.

## Known limits

- The first buzz to reach the server wins: a phone with a slow connection is at a disadvantage, so keep everyone on the same network.
- A player the host removed can join again with the session code, from 0 points.
- There is no undo after "Correct +1" or "Wrong": the host can correct the score, but a player who sits out waits for the next question.
- A player who leaves while offline keeps their nickname reserved until the host removes them or the session ends.
- A player who is offline when the host ends the game does not see the final scores.

## Troubleshooting

### Expo Go can't load the project

- The phone and the computer must be on the same Wi-Fi. Guest networks often block devices from reaching each other.
- The computer's firewall must allow incoming connections to Node.js, which runs both the Expo dev server and the game server. On Windows, a new Wi-Fi network is Public by default: allow Node.js for the current network's profile (Windows Security > Firewall & network protection > Allow an app through firewall), or set a trusted home network to Private (Settings > Network & internet > Wi-Fi > your network > Network profile type).

### The app can't reach the game server

1. On the phone, open `http://<computer-ip>:<PORT>/health` in a browser: `<computer-ip>` is the computer's LAN IP (see [Configuration](#configuration)) and `<PORT>` is 3000 unless you set `PORT`. It should show `{"status":"ok"}`.
2. If the page does not load: check that the server is running, then the Wi-Fi and firewall checks under [Expo Go can't load the project](#expo-go-cant-load-the-project).
3. If the page loads but the app still fails: you started Expo with `--tunnel` or changed `PORT`, so set `EXPO_PUBLIC_SOCKET_SERVER_URL` to `http://<computer-ip>:<PORT>` (see [Configuration](#configuration)).

### Expo Go and the project use different SDK versions

Expo Go from the app stores supports only the latest Expo SDK, and this project targets SDK 58. If your Expo Go is older, update it. If it is newer, upgrade the project from `BuzzerTogether/`:

```bash
npx expo install expo@latest
npx expo install --fix
npx expo-doctor
```

## Deploying the server

The defaults suit a game on a local network. For a server reachable from the internet:

- Run it behind a reverse proxy that terminates TLS, so the app connects over `https://` and `wss://`. The proxy must forward WebSocket upgrades: the app uses the WebSocket transport only.
- Expose only the proxy: block the server port (3000 unless you set `PORT`) in the host firewall. The server listens on every interface, and a direct connection skips TLS and the proxy's limits.
- Limit new connections per IP at the proxy. The proxy sees a WebSocket as one request, however many messages it carries, so the server caps what one connection can do: one Socket.IO socket, so one seat at most, and 10 failed joins (unknown or malformed session codes), after which it closes the connection. Filling the server (1000 sessions, 50 players each) or guessing codes then takes many new connections.
- Session codes have 4 characters, so on an internet-facing server these limits only slow guessing down: anyone who gets a code can join the game. The host can remove a player, but a removed player can join again with the code.
- Sessions live in memory: a restart ends every session. Run a single instance; instances do not share sessions.
- Before store builds, replace `com.example.buzzertogether` with your own `android.package` and `ios.bundleIdentifier` in `BuzzerTogether/app.json`, and replace `logo.png`, `icon.png`, `adaptive-icon.png` and `favicon.png` in `BuzzerTogether/assets/` (see [License](#license)).

## Versioning

Versions follow [Semantic Versioning](https://semver.org/). The app and the server are released together with the same number, set in `BuzzerTogether/app.json`, `BuzzerTogether/package.json` and `server/package.json`. Run the app and the server from the same version.

The server refuses an app whose protocol version (`PROTOCOL_VERSION` in `protocol.js`) differs from its own, and the app then asks you to update the older one.

## Contributing

Contributions are welcome. Report security problems privately: see [SECURITY.md](SECURITY.md). To contribute:

1. Fork the project.
2. Create a branch for your feature (`git checkout -b feature/my-feature`).
3. Run the checks: `npm test` and `npm run lint` in `BuzzerTogether/`, `npm test` in `server/`.
4. Commit your changes (`git commit -m "Add my feature"`).
5. Push your branch (`git push origin feature/my-feature`).
6. Open a pull request.

`server/src/protocol.js` and `BuzzerTogether/utils/protocol.js` must stay identical: a server test compares them. Bump `PROTOCOL_VERSION` in both when a change to the protocol breaks older apps or servers.

## License

Copyright (C) 2023-2026 BuzzerTogether contributors

- Code: GNU General Public License, version 3 only (`GPL-3.0-only`), see [LICENSE](LICENSE). You may use, change and share it; if you distribute the app or a modified version, you must provide its source code under the same license. It comes with no warranty.
- Inter font: SIL Open Font License 1.1, see [BuzzerTogether/assets/fonts/OFL.txt](BuzzerTogether/assets/fonts/OFL.txt).
- The BuzzerTogether logo (`BuzzerTogether/assets/logo.png`) and the app icons made from it (`icon.png`, `adaptive-icon.png` and `favicon.png` in `BuzzerTogether/assets/`) are not covered by the GPL: replace them in forks and in builds you distribute.
