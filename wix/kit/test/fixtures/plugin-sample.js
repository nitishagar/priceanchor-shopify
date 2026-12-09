// Tiny custom-element bundle exercising loadPluginBundle: defines one tag
// and leaves a marker proving the file was evaluated.
class FixtureEl extends HTMLElement {
  connectedCallback() {
    this.textContent = "fixture-ok";
  }
}
customElements.define("fixture-el", FixtureEl);
globalThis.__fixtureBundleEvaluated = true;
