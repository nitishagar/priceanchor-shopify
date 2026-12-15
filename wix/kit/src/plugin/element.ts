// Base class for Wix Site Plugin custom elements. Wix injects productId,
// selectedVariantId and selectedChoices as properties (possibly before this
// code loads); the kebab-case attributes update the same state. State is the
// truth: neither direction reflects, so every change notifies exactly once.
export interface PluginProductState {
  productId?: string;
  selectedVariantId?: string;
  selectedChoices?: unknown;
}

export type PluginStateListener = (state: PluginProductState) => void;

const OBSERVED = ["product-id", "selected-variant-id", "selected-choices"];

export class WixPluginElement extends HTMLElement {
  private state: PluginProductState = {};
  private listeners = new Set<PluginStateListener>();

  static get observedAttributes(): string[] {
    return OBSERVED;
  }

  get productId(): string | undefined {
    return this.state.productId;
  }

  set productId(value: string | undefined) {
    this.update({ productId: value });
  }

  get selectedVariantId(): string | undefined {
    return this.state.selectedVariantId;
  }

  set selectedVariantId(value: string | undefined) {
    this.update({ selectedVariantId: value });
  }

  get selectedChoices(): unknown {
    return this.state.selectedChoices;
  }

  set selectedChoices(value: unknown) {
    this.update({ selectedChoices: value });
  }

  getState(): PluginProductState {
    return { ...this.state };
  }

  subscribe(listener: PluginStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  attributeChangedCallback(
    name: string,
    _oldValue: string | null,
    newValue: string | null,
  ): void {
    if (name === "product-id") {
      this.update({ productId: newValue ?? undefined });
    } else if (name === "selected-variant-id") {
      this.update({ selectedVariantId: newValue ?? undefined });
    } else if (name === "selected-choices") {
      this.update({ selectedChoices: parseChoices(newValue) });
    }
  }

  connectedCallback(): void {
    // Re-apply properties Wix set before this code loaded (Wix's own
    // example pattern): lift each own value through the setter again, which
    // notifies once per applied value like any other change.
    for (const prop of ["productId", "selectedVariantId", "selectedChoices"]) {
      if (Object.prototype.hasOwnProperty.call(this, prop)) {
        const value = (this as unknown as Record<string, unknown>)[prop];
        delete (this as unknown as Record<string, unknown>)[prop];
        (this as unknown as Record<string, unknown>)[prop] = value;
      }
    }
  }

  private update(patch: Partial<PluginProductState>): void {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof PluginProductState>) {
      const value = patch[key];
      if (!Object.is(this.state[key], value)) {
        (this.state as Record<string, unknown>)[key] = value;
        changed = true;
      }
    }
    if (changed) this.notify();
  }

  private notify(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) listener(snapshot);
  }
}

function parseChoices(value: string | null): unknown {
  if (value === null || value === undefined) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}
