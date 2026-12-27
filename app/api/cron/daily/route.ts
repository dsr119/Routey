import { timingSafeEqual } from "node:crypto";
import { runDaily } from "@/lib/daily";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Vercel Cron calls this once a day with "Authorization: Bearer <CRON_SECRET>".
function allowed(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!allowed(req)) return new Response("Not allowed", { status: 401 });
  const result = await runDaily();
  return Response.json(result);
}
