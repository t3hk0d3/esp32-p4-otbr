import type { ComponentType } from 'preact';

// The only entry of the lazy page chunk: the Thread and Zigbee pages, by NAV id. The shell loads it on the first visit
// to one of them (shell/lazy_pages.ts), so their code stays out of the first screen.

export const pages: Partial<Record<string, ComponentType>> = {};
