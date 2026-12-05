import { copyFile, rename, rm } from "node:fs/promises";

const defaultOperations = { copyFile, rename, rm };

/** Move a verified file into place, retaining atomic publication across volumes. */
export async function promoteFile(source, target, operations = defaultOperations) {
  try {
    await operations.rename(source, target);
    return "renamed";
  } catch (error) {
    if (!error || error.code !== "EXDEV") throw error;
  }

  const destinationPartial = `${target}.novi-partial`;
  try {
    await operations.copyFile(source, destinationPartial);
    await operations.rename(destinationPartial, target);
    await operations.rm(source, { force: true });
    return "copied";
  } catch (error) {
    await operations.rm(destinationPartial, { force: true }).catch(() => undefined);
    throw error;
  }
}
