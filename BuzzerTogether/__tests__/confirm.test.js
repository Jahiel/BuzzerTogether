import { Alert } from "react-native";

import { confirm } from "../utils/confirm";

afterEach(() => jest.restoreAllMocks());

// Simulates the user pressing the button with the given label.
function pressing(label) {
  return jest.spyOn(Alert, "alert").mockImplementation((title, message, buttons) => {
    buttons.find((button) => button.text === label).onPress();
  });
}

const question = { title: "Leave the game?", message: "Your score will be lost.", confirmLabel: "Leave" };

test("resolves true when the user confirms", async () => {
  const alert = pressing("Leave");
  await expect(confirm(question)).resolves.toBe(true);
  expect(alert).toHaveBeenCalledWith("Leave the game?", "Your score will be lost.", [
    expect.objectContaining({ text: "Cancel", style: "cancel" }),
    expect.objectContaining({ text: "Leave", style: "destructive" }),
  ]);
});

test("resolves false when the user cancels", async () => {
  pressing("Cancel");
  await expect(confirm(question)).resolves.toBe(false);
});
