// POST {}  ->  cancels auto-renewal; access continues until the end of the paid period.
import { admin, handle, HttpError, json, razorpay, requireUser } from "../_shared/common.ts";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const db = admin();
  const { data: row } = await db.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle();
  if (!row?.razorpay_subscription_id || row.status !== "active") throw new HttpError(400, "There's no active plan to cancel.");
  await razorpay(`/subscriptions/${row.razorpay_subscription_id}/cancel`, { method: "POST", body: { cancel_at_cycle_end: 1 } });
  await db.from("subscriptions").update({ cancel_at_period_end: true, updated_at: new Date().toISOString() }).eq("user_id", user.id);
  return json(req, { ok: true, access_until: row.current_end });
}));
