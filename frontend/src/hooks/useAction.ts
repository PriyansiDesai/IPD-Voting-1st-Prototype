import { useState } from 'react';
import { useToast } from '../components/ui';

/** Run an admin action with a busy flag and a success / error toast. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, success: string, fn: () => Promise<unknown>): Promise<boolean> {
    setBusy(key);
    try {
      await fn();
      toast({ title: success, tone: 'success' });
      return true;
    } catch (e) {
      toast({ title: 'That didn’t work', description: (e as Error).message, tone: 'alert' });
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, run };
}
