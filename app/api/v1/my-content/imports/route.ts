import { handleImports } from "@/modules/my-content/import-http";

export function GET() { return handleImports("list"); }
export function POST(request: Request) { return handleImports("start", request); }
export function DELETE() { return handleImports("clear"); }
