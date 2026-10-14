export function personalDataProblem(error: unknown, title = "Personal data error") {
  const value = error as { status?: number; message?: string };
  const status = [400, 401, 404, 409, 503].includes(value?.status || 0) ? value.status! : 503;
  return Response.json({ title, status, detail: value?.status ? value.message : "Personal-data storage is unavailable. Retry shortly." }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
}
