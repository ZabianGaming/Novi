import { handleImports } from "@/modules/my-content/import-http";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleImports("retry", undefined, (await context.params).id);
}
