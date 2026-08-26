import type { ItemId } from "../domain/ids.ts";

export const LIBRARY_ITEM_KINDS = ["movie", "series", "season", "episode", "audiobook", "chapter"] as const;
export type LibraryItemKind = typeof LIBRARY_ITEM_KINDS[number];
export type LibraryItemState = "active" | "missing" | "unavailable" | "deleted";

export interface LibraryItem {
  id: ItemId;
  kind: LibraryItemKind;
  parentId: ItemId | null;
  preferredTitle: string;
  sortTitle: string;
  year: number | null;
  indexNumber: number | null;
  parentIndexNumber: number | null;
  runtimeSeconds: number | null;
  state: LibraryItemState;
  metadataRevision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalId {
  itemId: ItemId;
  provider: string;
  externalId: string;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryItemRepository {
  get(id: ItemId): Promise<LibraryItem | null>;
  findByExternalId(provider: string, externalId: string): Promise<LibraryItem | null>;
  listChildren(parentId: ItemId): Promise<LibraryItem[]>;
  upsert(item: LibraryItem): Promise<void>;
  putExternalId(externalId: ExternalId): Promise<void>;
}
