// POST {}  ->  permanently deletes the signed-in user's account.
// Cancels any live Razorpay subscription immediately so no further charges happen,
// then deletes the auth user (profiles and subscriptions rows cascade; payment logs keep no user link).
import { admin, handle, json, razorpay, requireUser } from "../_shared/common.ts";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const db = admin();
  const { data: row } = await db.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle();
  if (row?.razorpay_subscription_id && ["active", "created", "halted"].includes(row.status)) {
    await razorpay(`/subscriptions/${row.razorpay_subscription_id}/cancel`, { method: "POST", body: { cancel_at_cycle_end: 0 } })
      .catch((e) => console.error("cancel on delete failed", e));
  }
  const { error } = await db.auth.admin.deleteUser(user.id);
  if (error) throw error;
  return json(req, { ok: true });
}));
