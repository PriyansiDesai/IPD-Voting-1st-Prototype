import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { safeStorage } from './safeStorage';

/**
 * Who is "signed in". In the prototype this is chosen on the login screen;
 * in roadmap phase C it is replaced by an OIDC session (the JWT's issuer/subject).
 */
export type Principal = { kind: 'voter'; voter_id: string } | { kind: 'admin' };

type AuthState = {
  principal: Principal | null;
  signIn: (p: Principal) => void;
  signOut: () => void;
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      principal: null,
      signIn: (principal) => set({ principal }),
      signOut: () => set({ principal: null }),
    }),
    { name: 'quantumvote-auth', storage: createJSONStorage(() => safeStorage) },
  ),
);
