// POST { plan: "monthly" | "yearly" }  ->  { subscription_id, key_id, email, name }
// Creates a Razorpay subscription for the signed-in user; the browser then opens Razorpay Checkout.
import { admin, env, handle, HttpError, json, PLANS, razorpay, requireUser } from "../_shared/common.ts";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const { plan } = await req.json().catch(() => ({}));
  if (plan !== "monthly" && plan !== "yearly") throw new HttpError(400, "Choose the monthly or yearly plan.");

  const db = admin();
  const { data: existing } = await db.from("subscriptions").select("*").eq("user_id", user.id).maybeSingle();
  if (existing && ["active", "cancelled"].includes(existing.status) && existing.current_end && new Date(existing.current_end) > new Date()) {
    throw new HttpError(409, "You already have an active plan. Manage it from your account page.");
  }

  const sub = await razorpay("/subscriptions", {
    method: "POST",
    body: {
      plan_id: PLANS[plan as "monthly" | "yearly"](),
      total_count: plan === "monthly" ? 120 : 10,   // renews until cancelled (max 10 years)
      customer_notify: 1,
      notes: { user_id: user.id, email: user.email ?? "", plan },
    },
  });

  await db.from("subscriptions").upsert({
    user_id: user.id, plan, status: "created", razorpay_subscription_id: sub.id,
    cancel_at_period_end: false, updated_at: new Date().toISOString(),
  });

  const { data: profile } = await db.from("profiles").select("full_name, phone").eq("id", user.id).maybeSingle();
  return json(req, {
    subscription_id: sub.id, key_id: env("RAZORPAY_KEY_ID"),
    email: user.email, name: profile?.full_name ?? "", phone: profile?.phone ?? "",
  });
}));
