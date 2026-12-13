import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { familySites, lifeDirectory, validateFamilyManifest } from "@/lib/family";
import { FamilyRow, wholeNameRailWidth } from "@/components/family-row";
vi.mock("next/navigation", () => ({usePathname: () => "/"}));
vi.stubGlobal("matchMedia", () => ({matches:false, addEventListener() {}, removeEventListener() {}}));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
describe("Moving family standard", () => {
  it("keeps Moving first, the complete dated roster and Life last", () => {
    expect(familySites).toHaveLength(22);
    expect(familySites[0].slug).toBe("moving");
    render(<FamilyRow/>);
    const nav = screen.getByRole("navigation", {name:"Assist With family"});
    expect(nav.querySelector('[aria-current="page"]')).toHaveTextContent("Moving");
    const links = nav.querySelectorAll('ul a');
    expect(links[links.length-1]).toHaveAttribute("href", lifeDirectory);
    expect(screen.getByRole("button",{name:"All 22"})).toBeInTheDocument();
    expect(screen.getByRole("link", {name:"Food"})).toHaveAttribute("href", "https://assistwithfood.com/");
    expect(screen.getByRole("link", {name:"Research"})).toHaveAttribute("href", "https://assistwithresearch.com/");
    expect(screen.getByText("Splinterlands").previousElementSibling).toHaveClass("family-dot-hollow");
    expect(screen.getByText("Splinterlands").closest("a")).toBeNull();
  });
  it("loads the roster surface only when the opener is pressed, then opens it", async () => {
    render(<FamilyRow/>);
    const opener = screen.getByRole("button",{name:"All 22"});
    expect(opener).toHaveAttribute("aria-expanded","false");
    expect(screen.queryByText("Assist With · 22 sites")).toBeNull();
    await userEvent.setup().click(opener);
    expect(await screen.findByText("Assist With · 22 sites")).toBeInTheDocument();
    expect(screen.getByRole("button",{name:"All 22", hidden:true})).toHaveAttribute("aria-expanded","true");
  });
  it("ends the rail on the last whole name", () => {
    expect(wholeNameRailWidth([100, 180, 250, 330], 300)).toBe(258);
    expect(wholeNameRailWidth([100, 180, 250, 330], 338)).toBe(338);
    expect(wholeNameRailWidth([400], 300)).toBe(300);
  });
  it("fails invalid manifests closed and renders unsafe destinations as labels", () => {
    expect(validateFamilyManifest({version:2})).toBeNull();
    const site = {slug:"one",subject:"One",color:"#123456",status:"Live",href:"javascript:alert(1)"};
    expect(validateFamilyManifest({version:1,home:"https://assistwithlife.com",spaces:[site]})?.spaces[0].href).toBeUndefined();
    expect(validateFamilyManifest({version:1,home:"https://assistwithlife.com",spaces:[site,site]})).toBeNull();
  });
});
