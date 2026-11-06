import { handleTvRequest, packagedHeaders } from "./handler";

// Opaque-origin IPKs keep bearer-only authentication. Never accept cookies here.
export const GET = (request: Request) => handleTvRequest(request, false);
export const POST = (request: Request) => handleTvRequest(request, true);
export function OPTIONS() { return new Response(null, { status: 204, headers: packagedHeaders }); }
