"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import type { MethodReview, OrderReview } from "@/lib/website/orderTerms";

type PaymentChoice = {
  acceptedFor: string | null;
  locked: boolean;
  onChange: (buttonValue: string | null) => void;
};

type MethodChoice = { selection?: string | null; onSelect?: (value: string) => void };

export function OrderButton({ review, disabled, choice, methods = [], selection, onSelect }: {
  review: OrderReview | null; disabled: boolean; choice: PaymentChoice; methods?: MethodReview[];
} & MethodChoice) {
  const selected = methods.length === 1 ? methods[0] : methods.find(m => m.buttonValue === selection);
  const { pending } = useFormStatus();
  const receipt = review?.production_receipt_terms;
  const accepted = review !== null && choice.acceptedFor === review.buttonValue;
  return (
    <div className="space-y-4">
      {receipt && (
        <section className="space-y-2 whitespace-pre-line">
          <h3 className="font-bold">Villkor för överskottsel</h3>
          <p>{receipt.terms_text}</p>
          {receipt.price_model.kind === "fixed" && (
            <p>Fast inmatningspris {receipt.price_model.fixedOrePerKwh?.replace(".", ",")} öre/kWh exklusive moms</p>
          )}
          {Number(receipt.price_model.adjustmentOrePerKwh) !== 0 && (
            <p>{receipt.price_model.adjustmentOrePerKwh.startsWith("-") ? "Avdrag" : "Tillägg"} {receipt.price_model.adjustmentOrePerKwh.replace(/^-/, "").replace(".", ",")} öre/kWh exklusive moms</p>
          )}
          <p>Månadsavgift {receipt.price_model.monthlyFeeSekExVat.replace(".", ",")} kr per månad exklusive moms</p>
          {Number(receipt.price_model.monthlyFeeSekExVat) > 0 && receipt.price_model.monthlyFeePartialMonth && (
            <p>{receipt.price_model.monthlyFeePartialMonth === "per_day"
              ? "För en del av en månad beräknas avgiften per dag."
              : "Hela avgiften gäller även för en del av en månad."}</p>
          )}
          {receipt.examples && <p>{receipt.examples}</p>}
          {receipt.optional_payment && (
            <label className="flex items-start gap-3">
              <input type="checkbox" name="optional_payment" value={receipt.sha256} autoComplete="off"
                checked={accepted} disabled={pending || choice.locked}
                onChange={(event) => choice.onChange(event.target.checked ? review.buttonValue : null)} />
              {choice.locked && accepted && <input type="hidden" name="optional_payment" value={receipt.sha256} />}
              <span>{receipt.optional_payment} (frivilligt)</span>
            </label>
          )}
        </section>
      )}
      {review && <p>{review.payment_obligation.text}</p>}
      {methods.length === 1 && <p className="whitespace-pre-line">{methods[0].text}</p>}
      {methods.length > 1 && <fieldset className="space-y-3">
        <legend>Hur vill du att elen ska mätas?</legend>
        {methods.map(method => <label key={method.code} className="flex items-start gap-3">
          <input type="radio" name="metering_choice" required autoComplete="off" disabled={pending || choice.locked}
            checked={selected === method} value={method.code} onChange={() => onSelect?.(method.buttonValue)} />
          <span><strong>{method.label}</strong><br />{method.text}</span>
        </label>)}
      </fieldset>}
      {selected && <input type="hidden" name="requested_metering_method" value={selected.code} />}
      <button type="submit" disabled={disabled || pending || (methods.length > 0 && !selected)}
        name={review ? "payment_obligation" : selected ? "metering_confirmation" : undefined} value={selected?.buttonValue ?? review?.buttonValue}
        className="min-h-12 rounded-2xl bg-cyan-500 px-8 py-2 font-bold text-black transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-cyan-300/70">
        {pending ? "Tecknar..." : review?.payment_obligation.button ?? "Teckna elavtal"}
      </button>
    </div>
  );
}

// The parent remounts this step for every new quote, offer or rejected attempt.
export function OrderSubmit({ reference, disabled, choice, payment, selection, onSelect }: {
  reference: string | null; disabled: boolean; choice: PaymentChoice; payment: boolean;
} & MethodChoice) {
  const [methods, setMethods] = useState<MethodReview[]>([]);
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
        if (!controller.signal.aborted) { setMethods(data.methods ?? []); setReview(data.orderReview); }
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
  return <OrderButton review={payment ? review : null} disabled={disabled} choice={choice} methods={methods} selection={selection} onSelect={onSelect} />;
}
