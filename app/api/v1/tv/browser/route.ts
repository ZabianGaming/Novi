import { handleTvRequest } from "../standalone/handler";

// Hosted TV uses the existing website cookie session, with no CORS access.
export const GET = (request: Request) => handleTvRequest(request, false, true);
export const POST = (request: Request) => handleTvRequest(request, true, true);
