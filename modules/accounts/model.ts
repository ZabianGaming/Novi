import type { AccountRole } from "./roles";

export type { AccountRole };

export interface UserAccount {
  id: string;
  displayName: string;
  role: AccountRole;
  createdAt: string;
}

export const DEFAULT_ACCOUNT: UserAccount = {
  id: "local-owner",
  displayName: "Owner",
  role: "owner",
  createdAt: "2026-01-01T00:00:00.000Z",
};
