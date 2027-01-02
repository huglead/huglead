// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addButton,
  cardButton,
  isTextField,
  peopleButton,
  stepIdAt,
} from "../../src/lib/sequence-focus";

function byId(id: string): HTMLElement | null {
  return document.getElementById(id);
}

beforeEach(() => {
  document.body.innerHTML = `
    <div data-step="one"><button id="timing"></button><button aria-describedby="help" id="one"></button></div>
    <button data-place="root/1" id="add"></button>
    <button data-people="end:root" id="end"></button>
    <textarea id="text"></textarea>`;
});

afterEach(() => {
  document.body.replaceChildren();
});

describe("finding what to focus", () => {
  it("finds the button of a card", () => {
    expect(cardButton("one")).toBe(byId("one"));
    expect(cardButton("gone")).toBeNull();
    expect(cardButton(null)).toBeNull();
  });

  it("finds the button of a gap", () => {
    expect(addButton("root/1")).toBe(byId("add"));
    expect(addButton("root/2")).toBeNull();
  });

  it("finds the card or the end that lists people", () => {
    expect(peopleButton("end:root")).toBe(byId("end"));
    expect(peopleButton("all:true")).toBeNull();
  });
});

describe("where a key was pressed", () => {
  it("knows the fields that need their keys themselves", () => {
    expect(isTextField(byId("text"))).toBe(true);
    expect(isTextField(byId("one"))).toBe(false);
    expect(isTextField(null)).toBe(false);
  });

  it("knows the step of a card", () => {
    expect(stepIdAt(byId("timing"))).toBe("one");
    expect(stepIdAt(byId("add"))).toBeNull();
    expect(stepIdAt(window)).toBeNull();
  });
});
