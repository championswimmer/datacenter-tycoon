import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useModalDialogOpen } from "./useModalDialogOpen.js";

function Probe() {
  return <span data-testid="probe">{String(useModalDialogOpen())}</span>;
}

describe("useModalDialogOpen", () => {
  it("follows aria-modal dialogs coming and going", async () => {
    const { getByTestId } = render(<Probe />);
    expect(getByTestId("probe").textContent).toBe("false");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    await act(async () => {
      document.body.appendChild(dialog);
      await Promise.resolve();
    });
    expect(getByTestId("probe").textContent).toBe("true");
    await act(async () => {
      dialog.remove();
      await Promise.resolve();
    });
    expect(getByTestId("probe").textContent).toBe("false");
  });
});
