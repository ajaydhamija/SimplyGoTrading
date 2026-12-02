// Razorpay -> Supabase. Configure in Razorpay Dashboard > Webhooks with the secret RAZORPAY_WEBHOOK_SECRET
// and events: subscription.activated, .charged, .pending, .halted, .cancelled, .completed, .updated
// Deployed with --no-verify-jwt because Razorpay can't send a Supabase token; the HMAC signature is checked instead.
import { admin, env, hmacHex, rowFromRzp, safeEqual } from "../_shared/common.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const raw = await req.text();
  const expected = await hmacHex(env("RAZORPAY_WEBHOOK_SECRET"), raw);
  if (!safeEqual(expected, req.headers.get("x-razorpay-signature") ?? "")) {
    return new Response("bad signature", { status: 401 });
  }
  const evt = JSON.parse(raw);
  const sub = evt?.payload?.subscription?.entity;
  if (!sub) return new Response("ignored", { status: 200 });

  const db = admin();
  let userId: string | null = sub.notes?.user_id ?? null;
  if (!userId) {
    const { data } = await db.from("subscriptions").select("user_id").eq("razorpay_subscription_id", sub.id).maybeSingle();
    userId = data?.user_id ?? null;
  }
  if (!userId) return new Response("unknown subscription", { status: 200 });

  const row = { user_id: userId, ...rowFromRzp(sub) };
  if (evt.event === "subscription.cancelled") (row as any).cancel_at_period_end = true;
  await db.from("subscriptions").upsert(row);

  const pay = evt?.payload?.payment?.entity;
  if (pay?.id) {
    await db.from("payments").upsert({
      id: pay.id, user_id: userId, razorpay_subscription_id: sub.id,
      amount_paise: pay.amount, status: pay.status, raw: pay,
    });
  }
  return new Response("ok", { status: 200 });
});
