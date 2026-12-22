import { normalizeCode } from "../utils/codeInput";

describe("normalizeCode", () => {
  test("uppercases what the user types", () => {
    expect(normalizeCode("ab2c")).toBe("AB2C");
  });

  test("drops characters a code cannot contain", () => {
    expect(normalizeCode(" a-b 2c ")).toBe("AB2C");
    expect(normalizeCode("io01ab")).toBe("AB"); // I, O, 0 and 1 are not in the alphabet
  });

  test("stops at the code length", () => {
    expect(normalizeCode("ABCDEFG")).toBe("ABCD");
  });

  test("handles empty input", () => {
    expect(normalizeCode("")).toBe("");
    expect(normalizeCode(undefined)).toBe("");
  });
});
