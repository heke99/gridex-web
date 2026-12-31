"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import type { OrderReview } from "@/lib/website/orderTerms";

export function OrderButton({ review, disabled }: { review: OrderReview | null; disabled: boolean }) {
  const { pending } = useFormStatus();
  const receipt = review?.production_receipt_terms;
  return (
    <div className="space-y-4">
      {receipt && (
        <section className="space-y-2 whitespace-pre-line">
          <h3 className="font-bold">Villkor för överskottsel</h3>
          <p>{receipt.terms_text}</p>
          <p>{receipt.price_model.adjustmentOrePerKwh.startsWith("-") ? "Avdrag" : "Tillägg"} {receipt.price_model.adjustmentOrePerKwh.replace(/^-/, "").replace(".", ",")} öre/kWh</p>
          {receipt.examples && <p>{receipt.examples}</p>}
          {receipt.optional_payment && (
            <label className="flex items-start gap-3">
              <input type="checkbox" name="optional_payment" value={receipt.sha256} autoComplete="off" />
              <span>{receipt.optional_payment} (frivilligt)</span>
            </label>
          )}
        </section>
      )}
      {review && <p>{review.payment_obligation.text}</p>}
      <button type="submit" disabled={disabled || pending}
        name={review ? "payment_obligation" : undefined} value={review?.buttonValue}
        className="min-h-12 rounded-2xl bg-cyan-500 px-8 py-2 font-bold text-black transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-cyan-300/70">
        {pending ? "Tecknar..." : review?.payment_obligation.button ?? "Teckna elavtal"}
      </button>
    </div>
  );
}

// The parent remounts this step for every new quote, offer or rejected attempt.
export function OrderSubmit({ reference, disabled }: { reference: string | null; disabled: boolean }) {
  const [review, setReview] = useState<OrderReview | null | "loading" | "error">(reference === null ? null : "loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (reference === null) return;
    const controller = new AbortController();
    async function read(offer: string) {
      try {
        const response = await fetch('/api/checkout/legal-bundle?offer_reference=' + encodeURIComponent(offer),
          { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const { data } = await response.json();
        if (!data.complete || data.offer_reference !== offer || !Object.hasOwn(data, 'orderReview')) throw new Error();
        if (!controller.signal.aborted) setReview(data.orderReview);
      } catch {
        if (!controller.signal.aborted) setReview("error");
      }
    }
    void read(reference);
    return () => controller.abort();
  }, [reference, retry]);
  if (review === "loading") return <p role="status">Hämtar villkoren …</p>;
  if (review === "error") return <p role="alert">Villkoren kunde inte hämtas.{" "}
    <button className="underline" type="button" onClick={() => { setReview("loading"); setRetry(n => n + 1); }}>Försök igen</button>
  </p>;
  return <OrderButton review={review} disabled={disabled} />;
}
