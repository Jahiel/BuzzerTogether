import { resolveServerUrl } from "../utils/config";

const dev = { isDev: true, port: 3000 };
const prod = { isDev: false, port: 3000 };

describe("resolveServerUrl", () => {
  test("prefers the trimmed env URL, in development and production", () => {
    const envUrl = "  https://buzz.example.com  ";
    expect(resolveServerUrl({ ...dev, envUrl, hostUri: "192.168.1.5:8081" })).toBe(
      "https://buzz.example.com",
    );
    expect(resolveServerUrl({ ...prod, envUrl: "http://10.0.0.2:3000" })).toBe("http://10.0.0.2:3000");
  });

  test("rejects an env URL that is not http or https", () => {
    expect(resolveServerUrl({ ...dev, envUrl: "buzz.example.com" })).toBeNull();
    expect(resolveServerUrl({ ...dev, envUrl: "ws://buzz.example.com" })).toBeNull();
  });

  test("accepts an origin only", () => {
    expect(resolveServerUrl({ ...prod, envUrl: "https://buzz.example.com/" })).toBe(
      "https://buzz.example.com/",
    );
    expect(resolveServerUrl({ ...prod, envUrl: "https://buzz.example.com/game" })).toBeNull();
    expect(resolveServerUrl({ ...prod, envUrl: "http://10.0.0.2:3000/socket.io" })).toBeNull();
    expect(resolveServerUrl({ ...prod, envUrl: "https://buzz.example.com?room=1" })).toBeNull();
    expect(resolveServerUrl({ ...prod, envUrl: "HTTPS://buzz.example.com" })).toBeNull();
    expect(resolveServerUrl({ ...prod, envUrl: "Http://10.0.0.2:3000" })).toBeNull();
  });

  test("treats a blank env URL as unset", () => {
    expect(resolveServerUrl({ ...dev, envUrl: "  ", hostUri: "192.168.1.5:8081" })).toBe(
      "http://192.168.1.5:3000",
    );
  });

  test("in development, targets the computer that serves the bundle", () => {
    expect(resolveServerUrl({ ...dev, hostUri: "192.168.1.5:8081" })).toBe("http://192.168.1.5:3000");
    expect(resolveServerUrl({ ...dev, hostUri: "[fe80::1]:8081" })).toBe("http://[fe80::1]:3000");
    expect(resolveServerUrl({ ...dev, hostUri: "localhost:8081" })).toBe("http://localhost:3000");
  });

  test("falls back to localhost in development", () => {
    expect(resolveServerUrl({ ...dev })).toBe("http://localhost:3000");
  });

  test("has no default in production", () => {
    expect(resolveServerUrl({ ...prod, hostUri: "192.168.1.5:8081" })).toBeNull();
  });
});
