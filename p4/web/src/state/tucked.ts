import { signal } from '@preact/signals';

/** Whether what is above the page is out of view, because the page on a phone needs the room. */
export const tucked = signal(false);
