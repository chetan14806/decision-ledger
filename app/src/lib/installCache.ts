// Per-installation cache for the wired runtime of a handler (adapters, corpus cache, space list, site host).
// Forge may keep a function instance warm and reuse it, so a module-level cache must never serve one
// installation's values to another. The key comes from the invocation context the platform supplies,
// never from a payload. With no usable key nothing is cached: building per call is slower but safe.
// Pure: no @forge imports.

const MAX_KEY_LENGTH = 500;
const MAX_ENTRIES = 16;

function text(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_KEY_LENGTH ? v : undefined;
}

/**
 * Identity of the installation from a Forge invocation context, or undefined when the context carries none.
 * Tried in order: `installContext` (actions, events), `cloudId` (resolvers), `installation` (a string, or an object
 * with an `id`), `siteUrl`. The first one present is used, with its name as a prefix so two different fields never collide.
 */
export function installKey(context: unknown): string | undefined {
  if (typeof context !== 'object' || context === null) return undefined;
  const c = context as Record<string, unknown>;
  const inst = c.installation;
  const instId = text(inst) ?? (typeof inst === 'object' && inst !== null ? text((inst as Record<string, unknown>).id) : undefined);
  const parts: [string, string | undefined][] = [
    ['installContext', text(c.installContext)],
    ['cloudId', text(c.cloudId)],
    ['installation', instId],
    ['siteUrl', text(c.siteUrl)],
  ];
  for (const [name, value] of parts) if (value) return `${name}:${value}`;
  return undefined;
}

/**
 * `get(context)` returns the value built for that context's installation, building it once per installation.
 * A failed build is not kept, so a later call tries again. Without an installation key every call builds afresh.
 */
export function createInstallCache<T>(build: () => Promise<T>, maxEntries: number = MAX_ENTRIES): (context?: unknown) => Promise<T> {
  const byInstall = new Map<string, Promise<T>>();
  return (context) => {
    const key = installKey(context);
    if (key === undefined) return build();
    const hit = byInstall.get(key);
    if (hit) return hit;
    const p = build().catch((e: unknown) => {
      if (byInstall.get(key) === p) byInstall.delete(key); // let a later invocation try again
      throw e;
    });
    byInstall.set(key, p);
    while (byInstall.size > maxEntries) {
      const oldest = byInstall.keys().next().value;
      if (oldest === undefined) break;
      byInstall.delete(oldest);
    }
    return p;
  };
}
