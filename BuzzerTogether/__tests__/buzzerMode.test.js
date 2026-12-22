import { getBuzzerMode, getPenaltyLeft } from "../utils/buzzerMode";
import { RoundStatus } from "../utils/protocol";

const ME = "me";
const OTHER = "other";

function modeFor(round, { ready = true } = {}) {
  const session = { round: { buzzedPlayerId: null, lockedOutPlayerIds: [], ...round } };
  return getBuzzerMode({ ready, session, playerId: ME });
}

describe("getBuzzerMode", () => {
  test("is offline until the seat is ready, whatever the round", () => {
    expect(modeFor({ status: RoundStatus.OPEN }, { ready: false })).toBe("offline");
    expect(getBuzzerMode({ ready: true, session: null, playerId: ME })).toBe("offline");
  });

  test("waits while the buzzers are closed", () => {
    expect(modeFor({ status: RoundStatus.CLOSED })).toBe("waiting");
  });

  test("is open while the buzzers are open", () => {
    expect(modeFor({ status: RoundStatus.OPEN })).toBe("open");
  });

  test("shows who won the buzz", () => {
    expect(modeFor({ status: RoundStatus.BUZZED, buzzedPlayerId: ME })).toBe("won");
    expect(modeFor({ status: RoundStatus.BUZZED, buzzedPlayerId: OTHER })).toBe("lost");
  });

  test("keeps a wrong answerer out for the rest of the question", () => {
    expect(modeFor({ status: RoundStatus.OPEN, lockedOutPlayerIds: [ME] })).toBe("lockedOut");
    expect(
      modeFor({ status: RoundStatus.BUZZED, buzzedPlayerId: OTHER, lockedOutPlayerIds: [ME] }),
    ).toBe("lockedOut");
  });
});

test("getPenaltyLeft counts 750 ms down from the early touch, never below zero", () => {
  expect(getPenaltyLeft(10_000, 10_000)).toBe(750);
  expect(getPenaltyLeft(10_000, 10_749)).toBe(1);
  expect(getPenaltyLeft(10_000, 10_750)).toBe(0);
  expect(getPenaltyLeft(10_000, 60_000)).toBe(0);
});
