import { DEFAULT_ACCOUNT, type UserAccount } from "./model";

export const ACTIVE_ACCOUNT_KEY = "novi:accounts:active:v1";
export const ACCOUNTS_KEY = "novi:accounts:list:v1";
export const ACCOUNT_CHANGED_EVENT = "novi:account-changed";

export function getActiveAccount(): UserAccount {
  if (typeof window === "undefined") return DEFAULT_ACCOUNT;
  const accounts = getAccounts();
  const activeId = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return accounts.find((account) => account.id === activeId) ?? accounts[0] ?? DEFAULT_ACCOUNT;
}

export function getAccounts(): UserAccount[] {
  if (typeof window === "undefined") return [DEFAULT_ACCOUNT];
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || "[]") as unknown;
    const accounts = Array.isArray(parsed) ? parsed.filter(isAccount) : [];
    if (accounts.length) return accounts;
  } catch { /* Restore the local owner below. */ }
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([DEFAULT_ACCOUNT]));
  return [DEFAULT_ACCOUNT];
}

export function createLocalAccount(displayName: string): UserAccount {
  const clean = displayName.trim().slice(0, 60);
  if (!clean) throw new Error("A profile name is required.");
  const account: UserAccount = { id: crypto.randomUUID(), displayName: clean, role: "member", createdAt: new Date().toISOString() };
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify([...getAccounts(), account]));
  return account;
}

export function setActiveAccount(accountId: string) {
  if (!getAccounts().some((account) => account.id === accountId)) throw new Error("That profile does not exist.");
  localStorage.setItem(ACTIVE_ACCOUNT_KEY, accountId);
  window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED_EVENT));
}

export function accountStorageKey(resource: string, accountId = getActiveAccount().id) {
  return `novi:account:${accountId}:${resource}`;
}

function isAccount(value: unknown): value is UserAccount {
  if (!value || typeof value !== "object") return false;
  const account = value as Partial<UserAccount>;
  return typeof account.id === "string" && /^[a-z0-9-]{1,80}$/i.test(account.id) && typeof account.displayName === "string" && account.displayName.length > 0 && (account.role === "owner" || account.role === "member") && typeof account.createdAt === "string";
}
