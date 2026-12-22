"use client";

import { useState } from "react";
import { PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";

export default function PaymentForm({ onConfirmed }: { onConfirmed: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: "if_required",
        confirmParams: { return_url: `${window.location.origin}/` },
      });
      if (result.error) {
        setError(result.error.message ?? "Payment could not be confirmed. Try another payment method.");
        setBusy(false);
        return;
      }
      // The browser never marks an order paid. A signed Stripe webhook is authoritative.
      onConfirmed();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Secure checkout could not be completed.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <PaymentElement options={{ layout: { type: "accordion", defaultCollapsed: false } }} />
      </div>
      {error && <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">{error}</p>}
      <button type="submit" disabled={!stripe || busy} className="button-primary w-full justify-center disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? "Confirming securely…" : "Pay securely"}
      </button>
      <p className="text-center text-xs leading-5 text-slate-500">Apple Pay and Google Pay appear when enabled for this domain and supported by your device. Card payments are also available.</p>
    </form>
  );
}
