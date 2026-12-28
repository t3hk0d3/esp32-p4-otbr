/** 4310 as "4,310", in every browser. */
export const number = (n: number) => n.toLocaleString('en-US');

/** "1 frame", "4,310 frames". */
export const frames = (n: number) => `${number(n)} ${n === 1 ? 'frame' : 'frames'}`;
