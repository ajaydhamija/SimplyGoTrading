// POST { razorpay_payment_id, razorpay_subscription_id, razorpay_signature }
// Verifies the Checkout signature and switches the user's plan on immediately.
// (The webhook keeps it in sync afterwards: renewals, failures, cancellations.)
import { admin, env, handle, hmacHex, HttpError, json, razorpay, requireUser, rowFromRzp, safeEqual } from "../_shared/common.ts";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const b = await req.json().catch(() => ({}));
  const { razorpay_payment_id: pid, razorpay_subscription_id: sid, razorpay_signature: sig } = b;
  if (!pid || !sid || !sig) throw new HttpError(400, "Payment details are missing.");

  const expected = await hmacHex(env("RAZORPAY_KEY_SECRET"), `${pid}|${sid}`);
  if (!safeEqual(expected, String(sig))) throw new HttpError(400, "Payment signature didn't match. You haven't been charged twice; contact support if money was debited.");

  const db = admin();
  const { data: row } = await db.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle();
  if (!row || row.razorpay_subscription_id !== sid) throw new HttpError(403, "This payment belongs to a different account.");

  const sub = await razorpay(`/subscriptions/${sid}`);
  const update = rowFromRzp(sub);
  // Payment is verified, so grant access now even if Razorpay still reports "authenticated".
  update.status = "active";
  if (!update.current_end || new Date(update.current_end) < new Date()) {
    const end = new Date();
    if (update.plan === "yearly") end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
    update.current_end = end.toISOString();
  }
  await db.from("subscriptions").update(update).eq("user_id", user.id);

  const pay = await razorpay(`/payments/${pid}`).catch(() => null);
  await db.from("payments").upsert({
    id: pid, user_id: user.id, razorpay_subscription_id: sid,
    amount_paise: pay?.amount ?? null, status: pay?.status ?? "verified", raw: pay,
  });
  return json(req, { ok: true, plan: update.plan, current_end: update.current_end });
}));
