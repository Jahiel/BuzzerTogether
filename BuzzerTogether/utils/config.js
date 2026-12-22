import Constants from "expo-constants";

import { DEFAULT_SERVER_PORT } from "./protocol";

// Host part of Expo's "host:port" dev server address, IPv6 brackets included.
const HOST_PATTERN = /^(\[[^\]]+\]|[^:/]+)/;
// An origin only: socket.io-client reads a path as a namespace (the server has only "/"),
// and it cannot parse an uppercase scheme.
const ORIGIN_PATTERN = /^https?:\/\/[^/?#\s]+\/?$/;

// Pure, so it can be tested: SERVER_URL below feeds it the real environment.
// In development the game server is assumed to run on the computer that serves the bundle.
export function resolveServerUrl({ envUrl, hostUri, isDev, port }) {
  const url = envUrl?.trim();
  if (url) return ORIGIN_PATTERN.test(url) ? url : null;
  if (!isDev) return null;
  const host = hostUri?.match(HOST_PATTERN)?.[1] ?? "localhost";
  return `http://${host}:${port}`;
}

export const SERVER_URL = resolveServerUrl({
  envUrl: process.env.EXPO_PUBLIC_SOCKET_SERVER_URL, // literal access: Expo inlines it at build time
  hostUri: Constants.expoConfig?.hostUri,
  isDev: __DEV__,
  port: DEFAULT_SERVER_PORT,
});
