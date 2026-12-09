// happy-dom may lack the modal part of <dialog>: a minimal stand-in that toggles `open`.
export function stubDialog(): void {
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

/** Stubs the phone media query. */
export function viewport({ phone = false } = {}): void {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width') ? phone : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}
