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

/** Stubs the phone media query; the returned function crosses its width, as turning a phone does. */
export function viewport({ phone = false } = {}): (phone: boolean) => void {
  let isPhone = phone;
  const listeners = new Set<() => void>();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('max-width') ? isPhone : false;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  return (now) => {
    isPhone = now;
    for (const listener of [...listeners]) listener();
  };
}
