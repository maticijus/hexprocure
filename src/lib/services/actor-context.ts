import { AsyncLocalStorage } from "node:async_hooks";

export interface TokenAttribution {
  id: string;
  kind: string;
  label: string | null;
}

interface Holder {
  token: TokenAttribution | null;
}

const storage = new AsyncLocalStorage<Holder>();

/** Opens the holder for the current request. Must run synchronously at the start
 *  of getActor (before any await) so the caller's continuation inherits it; the
 *  holder is filled in once the token is verified. Lets audit() attribute every
 *  write without threading the token through each service signature. */
export function beginActorContext(): Holder {
  const holder: Holder = { token: null };
  storage.enterWith(holder);
  return holder;
}

export function currentTokenAttribution(): TokenAttribution | null {
  return storage.getStore()?.token ?? null;
}
