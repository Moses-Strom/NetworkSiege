const storageKey = 'siege.nano-drafts';
const lifetime = 15 * 60_000;
const limit = 8;
const sizeLimit = 4096;

type Draft = { text: string; revision: string; expiresAt: number };
type Drafts = [string, Draft][];

function read(): Drafts {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.slice(-limit).filter((entry) => Array.isArray(entry) &&
      typeof entry[0] === 'string' && typeof entry[1]?.text === 'string' &&
      typeof entry[1].revision === 'string' && entry[1].expiresAt > Date.now() &&
      new Blob([entry[1].text]).size <= sizeLimit);
  } catch {
    return [];
  }
}

function save(entries: Drafts) {
  try {
    if (entries.length) sessionStorage.setItem(storageKey, JSON.stringify(entries.slice(-limit)));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Editing and saving still work if browser storage is unavailable.
  }
}

export function getNanoDraft(key: string) {
  const entries = read();
  save(entries);
  return entries.find(([id]) => id === key)?.[1];
}

export function setNanoDraft(key: string, revision?: string, text?: string) {
  const entries = read().filter(([id]) => id !== key);
  if (revision && text !== undefined && new Blob([text]).size <= sizeLimit) {
    entries.push([key, { text, revision, expiresAt: Date.now() + lifetime }]);
  }
  save(entries);
}

export function clearRoundDrafts(round: string) {
  save(read().filter(([id]) => !id.startsWith(round + '/')));
}

export function clearNanoDrafts() {
  save([]);
}
