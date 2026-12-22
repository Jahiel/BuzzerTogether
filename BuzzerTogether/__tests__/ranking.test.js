import { describeWinner, rankPlayers } from "../utils/ranking";

const player = (name, score) => ({ id: name.toLowerCase(), name, score, connected: true });

describe("rankPlayers", () => {
  test("sorts by score, then name, with competition ranks", () => {
    const players = [player("Zoe", 2), player("Carl", 0), player("Adam", 3), player("Bea", 2)];
    expect(rankPlayers(players).map(({ name, rank }) => [name, rank])).toEqual([
      ["Adam", 1],
      ["Bea", 2],
      ["Zoe", 2],
      ["Carl", 4],
    ]);
  });

  test("keeps every player field and leaves the input untouched", () => {
    const players = [player("Bea", 1), player("Adam", 1)];
    const [first] = rankPlayers(players);
    expect(first).toEqual({ ...player("Adam", 1), rank: 1 });
    expect(players.map((p) => p.name)).toEqual(["Bea", "Adam"]);
  });
});

describe("describeWinner", () => {
  test("covers empty sessions and scoreless games", () => {
    expect(describeWinner([])).toBe("No players joined.");
    expect(describeWinner([player("Adam", 0), player("Bea", 0)])).toBe("Nobody scored.");
  });

  test("names the single winner", () => {
    expect(describeWinner([player("Bea", 1), player("Adam", 4)])).toBe("Adam wins!");
  });

  test("lists tied winners in name order", () => {
    expect(describeWinner([player("Zoe", 2), player("Bea", 2), player("Carl", 1)])).toBe(
      "It's a tie: Bea and Zoe!",
    );
    expect(describeWinner([player("Zoe", 2), player("Bea", 2), player("Adam", 2)])).toBe(
      "It's a tie: Adam, Bea and Zoe!",
    );
  });
});
