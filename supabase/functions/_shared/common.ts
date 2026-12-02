// Shared helpers for SimplyGo Trading edge functions (Deno).
import { createClient, SupabaseClient, User } from "npm:@supabase/supabase-js@2.45.4";

export const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};

// Browsers call these functions from the GitHub Pages site.
const ALLOWED = (Deno.env.get("SITE_ORIGINS") ?? "https://ajaydhamija.github.io,http://localhost:8000")
  .split(",").map((s) => s.trim());

export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

export const admin = (): SupabaseClient =>
  createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

/** Resolve the signed-in user from the request's Authorization header. */
export async function requireUser(req: Request): Promise<User> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Sign in first.");
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session has expired. Sign in again.");
  return data.user;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ---------------------------------------------------------------- Razorpay
const RZP = "https://api.razorpay.com/v1";

export async function razorpay(path: string, init: { method?: string; body?: unknown } = {}) {
  const auth = btoa(`${env("RAZORPAY_KEY_ID")}:${env("RAZORPAY_KEY_SECRET")}`);
  const r = await fetch(`${RZP}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new HttpError(502, data?.error?.description ?? `Razorpay error ${r.status}`);
  return data;
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const PLANS = {
  monthly: () => env("RAZORPAY_PLAN_MONTHLY"),
  yearly: () => env("RAZORPAY_PLAN_YEARLY"),
};

const ts = (unix?: number | null) => (unix ? new Date(unix * 1000).toISOString() : null);

/** Map a Razorpay subscription entity onto our subscriptions row. */
export function rowFromRzp(sub: Record<string, any>) {
  const plan = sub.plan_id === Deno.env.get("RAZORPAY_PLAN_YEARLY") ? "yearly" : "monthly";
  const status = ({
    active: "active", authenticated: "created", created: "created", pending: "active",
    halted: "halted", cancelled: "cancelled", completed: "expired", expired: "expired",
  } as Record<string, string>)[sub.status] ?? sub.status;
  return {
    plan, status,
    razorpay_subscription_id: sub.id,
    razorpay_customer_id: sub.customer_id ?? null,
    current_start: ts(sub.current_start),
    current_end: ts(sub.current_end) ?? ts(sub.charge_at),
    updated_at: new Date().toISOString(),
  };
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
    try {
      return await fn(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json(req, { error: e instanceof Error ? e.message : "Unexpected error" }, status);
    }
  };
}
