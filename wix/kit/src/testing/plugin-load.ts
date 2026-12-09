import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

export interface LoadedPluginBundle {
  window: Window & typeof globalThis;
  element: CustomElementConstructor;
}

// Loads a built plugin file (the real bundle, not the sources) in jsdom and
// returns the custom element it defines. Ports use this for their bundle
// tests: a bundle that fails to define its tag fails the suite.
export function loadPluginBundle(
  path: string,
  tag: string,
): LoadedPluginBundle {
  const code = readFileSync(path, "utf8");
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
    url: "https://example.com",
    runScripts: "outside-only",
  });
  dom.window.eval(code);
  const element = dom.window.customElements.get(tag);
  if (!element) {
    throw new Error(`plugin bundle did not define <${tag}>`);
  }
  return {
    window: dom.window as unknown as Window & typeof globalThis,
    element,
  };
}
