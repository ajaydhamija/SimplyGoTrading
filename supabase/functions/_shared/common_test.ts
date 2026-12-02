import { hmacHex, safeEqual, rowFromRzp } from "./common.ts";
import { createHmac } from "node:crypto";

Deno.test("checkout signature matches Razorpay's HMAC-SHA256(payment_id|subscription_id)", async () => {
  const secret = "test_secret_key", msg = "pay_29QQoUBi66xm2f|sub_00000000000001";
  const node = createHmac("sha256", secret).update(msg).digest("hex");
  const ours = await hmacHex(secret, msg);
  if (ours !== node) throw new Error(`mismatch ${ours} vs ${node}`);
  if (!safeEqual(ours, node)) throw new Error("safeEqual failed on equal strings");
  if (safeEqual(ours, node.slice(0, -1) + "0") && !node.endsWith("0")) throw new Error("safeEqual accepted a tampered signature");
});

Deno.test("webhook signature over raw body", async () => {
  const body = JSON.stringify({ event: "subscription.charged", payload: {} });
  const node = createHmac("sha256", "whsec").update(body).digest("hex");
  if (await hmacHex("whsec", body) !== node) throw new Error("webhook hmac mismatch");
});

Deno.test("maps a Razorpay subscription to our row", () => {
  Deno.env.set("RAZORPAY_PLAN_YEARLY", "plan_Y");
  const r = rowFromRzp({ id: "sub_1", plan_id: "plan_Y", status: "active", current_start: 1764700000, current_end: 1796236000, customer_id: "cust_1" });
  if (r.plan !== "yearly" || r.status !== "active" || !r.current_end?.startsWith("2026-12")) throw new Error(JSON.stringify(r));
  const m = rowFromRzp({ id: "sub_2", plan_id: "plan_M", status: "authenticated", charge_at: 1764700000 });
  if (m.plan !== "monthly" || m.status !== "created" || !m.current_end) throw new Error(JSON.stringify(m));
});
