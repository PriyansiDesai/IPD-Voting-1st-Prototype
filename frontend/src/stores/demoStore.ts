import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { CryptoMode } from '../types/api';
import { safeStorage } from './safeStorage';

export type DemoSpeed = 'slow' | 'normal' | 'fast';

/** Presenter-panel settings (docs/MASTER_PLAN.md §14.7). Visible to admins or with ?demo=1. */
type DemoState = {
  eavesdrop: boolean;
  cryptoMode: CryptoMode;
  speed: DemoSpeed;
  set: (patch: Partial<Pick<DemoState, 'eavesdrop' | 'cryptoMode' | 'speed'>>) => void;
};

export const useDemoStore = create<DemoState>()(
  persist(
    (set) => ({
      eavesdrop: false,
      cryptoMode: 'bb84_fernet',
      speed: 'normal',
      set: (patch) => set(patch),
    }),
    {
      name: 'quantumvote-demo-settings',
      storage: createJSONStorage(() => safeStorage),
      partialize: ({ eavesdrop, cryptoMode, speed }) => ({ eavesdrop, cryptoMode, speed }),
    },
  ),
);

/** Multiplier for animation/step durations. */
export const SPEED_FACTOR: Record<DemoSpeed, number> = { slow: 1.8, normal: 1, fast: 0.35 };
