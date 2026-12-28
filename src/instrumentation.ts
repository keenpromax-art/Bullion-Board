import { reportError } from "@/lib/log";

// Next.js calls this for every error a page or route did not handle itself.
export async function onRequestError(err: unknown, req: { path: string; method: string }, ctx: { routePath: string }) {
  await reportError(ctx.routePath, err, { method: req.method, path: req.path.split("?")[0] });
}
