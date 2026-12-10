import { DEMO_NOW } from './dataset';

const LOADED_AT = Date.now();

/** The demo's "now": starts at DEMO_NOW (inside the SESS-004 window) and ticks in real time. */
export function demoNow(): Date {
  return new Date(DEMO_NOW.getTime() + (Date.now() - LOADED_AT));
}
