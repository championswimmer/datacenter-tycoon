import { render, screen } from "@testing-library/react";
import App from "./App.js";

describe("App", () => {
  it("renders", () => {
    render(<App />);
    expect(screen.getByText("Datacenter Tycoon 3D")).toBeTruthy();
  });
});
