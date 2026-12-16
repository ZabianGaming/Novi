import { handleImports } from "@/modules/my-content/import-http";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleImports("status", undefined, (await context.params).id);
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handleImports("dismiss", undefined, (await context.params).id);
}
