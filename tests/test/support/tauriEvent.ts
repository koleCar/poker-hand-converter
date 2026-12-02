/**
 * `@tauri-apps/api/event` for the desktop app's modules under Vitest: no
 * events unless a test sends one (`fireEvent`) to what listens now.
 */
type Listener = (event: { event: string; payload: unknown }) => void;

const listeners = new Map<string, Set<Listener>>();

export async function listen(name: string, handler: Listener): Promise<() => void> {
  const set = listeners.get(name) ?? new Set<Listener>();
  listeners.set(name, set);
  set.add(handler);
  return () => {
    set.delete(handler);
  };
}

/** Send an event to its listeners in this test. */
export function fireEvent(name: string, payload: unknown): void {
  for (const handler of [...(listeners.get(name) ?? [])]) handler({ event: name, payload });
}

/** How many listen to `name` now. */
export function listenerCount(name: string): number {
  return listeners.get(name)?.size ?? 0;
}

export async function emit(): Promise<void> {}
