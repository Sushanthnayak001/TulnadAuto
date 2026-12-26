// Customer wallet backed by the customer_wallet_ledger table (balance = SUM of entries).
// Money only enters the wallet through a confirmed provider top-up or a refund — neither is faked here:
// no payment provider is configured, so there is no top-up endpoint.
import { sql } from "./db.mjs";

export const WALLET_METHOD = "Tulnad Wallet";
export const TOPUP_AVAILABLE = false;

export async function walletBalance(customerId) {
  return (await sql("SELECT COALESCE(SUM(amount), 0) AS balance FROM customer_wallet_ledger WHERE customer_id = ?").get(customerId)).balance;
}

export async function walletView(customerId) {
  const rows = await sql("SELECT id, booking_id, type, amount, description, reference, created_at FROM customer_wallet_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 100").all(customerId);
  return {
    balance: await walletBalance(customerId),
    topUpAvailable: TOPUP_AVAILABLE,
    topUpNote: "Adding money needs an online payment provider, which isn't connected yet.",
    transactions: rows.map((r) => ({ id: r.id, bookingId: r.booking_id, type: r.type, amount: r.amount, description: r.description, reference: r.reference, createdAt: r.created_at })),
  };
}

/** Debits a completed ride (call inside the completion transaction). Idempotent per booking. */
export async function debitRide(customerId, bookingId, code, amount) {
  if (amount <= 0) return;
  await sql("INSERT INTO customer_wallet_ledger (customer_id, booking_id, type, amount, description, dedupe_key, created_at) VALUES (?, ?, 'RIDE_PAYMENT', ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(customerId, bookingId, -amount, `Ride ${code}`, `ride:${bookingId}`, Date.now());
}
