import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { websiteServerSigningKeyring } from "@/lib/website/serverTokenSecret";
import type { OpsPublicContract } from "@/lib/ops/client";
import type { PublicEnergyDirection, PublicProductionPricing } from "@/lib/website/publicContractContract";
import { isStrictCalendarDate } from "@/lib/website/businessDate";
import { isWebsitePriceOptionTerms, type WebsitePriceOptionTerms } from "@/lib/website/priceOptionTerms";
import type { WebsiteCustomerType } from "@/lib/website/customerType";
import type { RequestedStartMode } from "@/lib/website/requestedStart";
import type {
  WebsiteInvoiceDeliveryMethod,
  WebsitePricingPreview,
  WebsitePriceArea,
  WebsiteQuoteAssumption,
  WebsiteQuoteMarketSource,
  WebsiteQuoteMarketReference,
  WebsiteQuoteSettlement,
} from "@/lib/website/publicApi";

const CURRENT_TOKEN_VERSION = "v7";
const ACCEPTED_TOKEN_VERSIONS = new Set([CURRENT_TOKEN_VERSION]);

type QuoteFees = NonNullable<WebsitePricingPreview["specification"]>["fees"];
type QuoteBasis = NonNullable<WebsitePricingPreview["specification"]>["basis"];

/** Immutable browser signature around the exact OPS quote snapshot shown to the customer. */
export type WebsitePricingQuote = {
  version: 6;
  created_at: string;
  issued_at: string;
  // OPS valid_until is retained only as V1 compatibility/audit metadata.
  // Customer-visible website quotes are not invalidated because wall-clock time passes.
  expires_at?: string | null;
  valid_until: string;
  customer_type: WebsiteCustomerType;
  requested_start_mode: RequestedStartMode;
  quote_attempt_id: string | null;
  location_fingerprint: string;
  pricing_snapshot_reference: string;
  ops_quote_reference: string;
  resolution_id: string;
  energy_direction: PublicEnergyDirection;
  production_pricing: PublicProductionPricing | null;
  start_date: string;
  public_contract_etag: string | null;
  publication_revision: number | null;
  contract_payload_sha256: string | null;
  legal_bundle_version: string | null;
  legal_document_hashes: Record<string, string>;
  contract: {
    offer_reference: string;
    contract_reference: string | null;
    product_code: string | null;
    name: string;
    contract_type: WebsitePricingPreview["contract"]["contractType"];
  };
  price_area_code: WebsitePriceArea;
  estimated_monthly_kwh: number;
  annual_consumption_kwh: number;
  price_option_reference: string;
  price_option_terms?: WebsitePriceOptionTerms;
  area_price_reference: string | null;
  invoice_delivery_method: WebsiteInvoiceDeliveryMethod;
  selected_component_references: string[];
  mandatory_component_references: string[];
  conditional_component_references: string[];
  site_count: number;
  price_per_kwh_ore: number;
  total_monthly_cost_sek: number;
  total_monthly_cost_incl_vat_sek: number;
  total_yearly_cost_sek: number | null;
  yearly_vat_included?: boolean;
  pricing_interval: string;
  estimate_method: string;
  source_period: string | null;
  source_window: { start: string; end: string } | null;
  market_data_timestamp: string | null;
  is_binding: boolean;
  settlement: WebsiteQuoteSettlement;
  assumptions: WebsiteQuoteAssumption[];
  market_sources: WebsiteQuoteMarketSource[];
  market_reference: WebsiteQuoteMarketReference | null;
  pricing_snapshot_schema_version: string;
  specification: {
    basis?: QuoteBasis;
    fees?: QuoteFees;
    canonicalLines?: NonNullable<WebsitePricingPreview["specification"]>["canonicalLines"];
  };
};

export type PricingQuoteVerification =
  | { ok: true; quote: WebsitePricingQuote }
  | { ok: false; reason: "invalid" | "expired" | "not_configured" };

function quoteKeys() { return websiteServerSigningKeyring("pricing-quote"); }
export function websitePricingQuoteConfigured(): boolean { return Boolean(quoteKeys()); }
function base64url(value: string): string { return Buffer.from(value).toString("base64url"); }
function fromBase64url(value: string): string | null {
  try { return Buffer.from(value, "base64url").toString("utf8"); } catch { return null; }
}
function hmac(value: string, secret: string): string { return createHmac("sha256", secret).update(value).digest("base64url"); }
function equalSignature(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function normalized(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("sv-SE");
}
export function pricingLocationFingerprint(input: { postalCode: string; city: string; address: string }, kid?: string): string | null {
  const keyring = quoteKeys();
  const secret = kid ? keyring?.verification.find((key) => key.kid === kid)?.key : keyring?.active.key;
  if (!secret) return null;
  return hmac(`location:${[normalized(input.postalCode).replace(/\s/g, ""), normalized(input.city), normalized(input.address)].join("|")}`, secret);
}
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }
function text(value: unknown): value is string { return typeof value === "string" && Boolean(value.trim()); }
function validArea(value: unknown): value is WebsitePriceArea { return value === "SE1" || value === "SE2" || value === "SE3" || value === "SE4"; }
function cloneRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}
function publicQuoteFees(value: unknown): QuoteFees | undefined { return cloneRecord(value) as QuoteFees | undefined; }
function cloneBasis(value: unknown): QuoteBasis | undefined { return cloneRecord(value); }
function validDate(value: unknown): value is string { return text(value) && Number.isFinite(Date.parse(value)); }
function optionalLegacyDate(value: unknown): boolean { return value == null || validDate(value); }
function validUuidV4(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function validInvoiceDeliveryMethod(value: unknown): value is WebsiteInvoiceDeliveryMethod {
  return value === "email" || value === "e_invoice" || value === "paper" || value === "direct_debit";
}
function validReferences(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100 &&
    value.every((item) => typeof item === "string" && /^[a-z0-9][a-z0-9_-]{2,159}$/i.test(item)) &&
    new Set(value).size === value.length;
}

function validSettlement(value: unknown): value is WebsiteQuoteSettlement {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return ["fixed_price", "market_monthly", "market_hourly", "market_quarter_hour", "portfolio", "mixed"].includes(String(row.model ?? "")) &&
    ["fixed_energy_price", "pricing_model", "portfolio_pricing_model", "mixed_pricing_model"].includes(String(row.customer_accepts ?? "")) &&
    typeof row.energy_price_locked_at_signup === "boolean" &&
    row.uses_actual_metered_consumption === true &&
    ["not_applicable", "indicative_preview_only"].includes(String(row.market_data_role ?? "")) &&
    ["fixed", "month", "hour", "quarter_hour", "portfolio_period", "mixed_components"].includes(String(row.settlement_resolution ?? ""));
}

function isQuote(value: unknown): value is WebsitePricingQuote {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const q = value as Partial<WebsitePricingQuote>;
  const c = q.contract;
  const createdAt = q.created_at ?? q.issued_at;
  return q.version === 6 && validDate(createdAt) && validDate(q.issued_at) &&
    optionalLegacyDate(q.expires_at) && validDate(q.valid_until) &&
    (q.customer_type === "private" || q.customer_type === "business") &&
    (q.requested_start_mode === "earliest_possible" || q.requested_start_mode === "specific_date") &&
    validUuidV4(q.quote_attempt_id) &&
    text(q.location_fingerprint) && text(q.pricing_snapshot_reference) && text(q.ops_quote_reference) && text(q.resolution_id) &&
    (q.energy_direction === "consumption" || q.energy_direction === "production") && isStrictCalendarDate(q.start_date) &&
    Boolean(c && text(c.offer_reference) && text(c.name) && text(c.contract_type)) &&
    validArea(q.price_area_code) && finite(q.estimated_monthly_kwh) && finite(q.annual_consumption_kwh) &&
    text(q.price_option_reference) && (q.price_option_terms === undefined || isWebsitePriceOptionTerms(q.price_option_terms)) &&
    (q.area_price_reference === null || text(q.area_price_reference)) &&
    validInvoiceDeliveryMethod(q.invoice_delivery_method) &&
    validReferences(q.selected_component_references) && validReferences(q.mandatory_component_references) &&
    validReferences(q.conditional_component_references) && typeof q.site_count === "number" &&
    Number.isInteger(q.site_count) && q.site_count >= 1 && q.site_count <= 1_000 &&
    finite(q.price_per_kwh_ore) && finite(q.total_monthly_cost_sek) && finite(q.total_monthly_cost_incl_vat_sek) &&
    text(q.pricing_interval) && text(q.estimate_method) && typeof q.is_binding === "boolean" && validSettlement(q.settlement) &&
    Array.isArray(q.assumptions) && Array.isArray(q.market_sources) && text(q.pricing_snapshot_schema_version);
}

export const MAX_WEBSITE_PRICING_TOKEN_LENGTH = 24_000;

export function issueWebsitePricingQuote(input: {
  preview: WebsitePricingPreview;
  contract: OpsPublicContract;
  customerType: WebsiteCustomerType;
  requestedStartMode: RequestedStartMode;
  quoteAttemptId: string;
  location: { postalCode: string; city: string; address: string };
  now?: Date;
}): { token: string; quote: WebsitePricingQuote } | null {
  const keyring = quoteKeys();
  const secret = keyring?.active.key ?? null;
  const locationFingerprint = pricingLocationFingerprint(input.location);
  const now = input.now ?? new Date();
  const area = input.preview.price_area_code ?? input.preview.priceArea;
  const validUntil = input.preview.valid_until;
  const validUntilTimestamp = typeof validUntil === "string" ? Date.parse(validUntil) : Number.NaN;
  const required = input.preview.ops_quote_reference && input.preview.resolution_id && input.preview.start_date &&
    input.preview.price_option_reference && input.preview.invoice_delivery_method && Number.isInteger(input.preview.site_count) &&
    input.preview.pricing_interval && input.preview.estimate_method && input.preview.pricing_snapshot_schema_version &&
    typeof input.preview.is_binding === "boolean" && validSettlement(input.preview.settlement) && Number.isFinite(validUntilTimestamp);
  if (!secret || !locationFingerprint || !validArea(area) || !required || !finite(input.preview.kwh) ||
      !finite(input.preview.annual_consumption_kwh) || !finite(input.preview.pricePerKwhOre) ||
      !finite(input.preview.totalMonthlyCostSek) || !finite(input.preview.totalMonthlyCostInclVatSek)) return null;

  const pricingSnapshotReference = input.preview.pricing_snapshot_reference ?? `wps_${createHash("sha256").update([input.contract.offer_reference, area, String(input.preview.kwh), now.toISOString()].join("|")).digest("hex").slice(0, 24)}`;
  const quote: WebsitePricingQuote = {
    version: 6,
    created_at: now.toISOString(),
    issued_at: now.toISOString(),
    expires_at: input.preview.pricing_expires_at ?? null,
    valid_until: validUntil as string,
    customer_type: input.customerType,
    requested_start_mode: input.requestedStartMode,
    quote_attempt_id: input.quoteAttemptId,
    location_fingerprint: locationFingerprint,
    pricing_snapshot_reference: pricingSnapshotReference,
    ops_quote_reference: input.preview.ops_quote_reference as string,
    resolution_id: input.preview.resolution_id,
    energy_direction: input.preview.energy_direction,
    production_pricing: input.preview.production_pricing,
    start_date: input.preview.start_date,
    public_contract_etag: input.preview.public_contract_etag ?? null,
    publication_revision: input.preview.publication_revision ?? null,
    contract_payload_sha256: input.preview.contract_payload_sha256 ?? null,
    legal_bundle_version: input.preview.legal_bundle_version ?? null,
    legal_document_hashes: input.preview.legal_document_hashes ?? {},
    contract: {
      offer_reference: input.contract.offer_reference,
      contract_reference: input.preview.contract.contract_reference ?? null,
      product_code: input.contract.product_code ?? null,
      name: input.contract.name,
      contract_type: input.preview.contract.contractType,
    },
    price_area_code: area,
    estimated_monthly_kwh: input.preview.kwh,
    annual_consumption_kwh: input.preview.annual_consumption_kwh,
    price_option_reference: input.preview.price_option_reference,
    price_option_terms: input.preview.price_option_terms,
    area_price_reference: input.preview.area_price_reference,
    invoice_delivery_method: input.preview.invoice_delivery_method,
    selected_component_references: [...new Set(input.preview.selected_component_references ?? [])],
    mandatory_component_references: [...new Set(input.preview.mandatory_component_references ?? [])],
    conditional_component_references: [...new Set(input.preview.conditional_component_references ?? [])],
    site_count: input.preview.site_count,
    price_per_kwh_ore: input.preview.pricePerKwhOre,
    total_monthly_cost_sek: input.preview.totalMonthlyCostSek,
    total_monthly_cost_incl_vat_sek: input.preview.totalMonthlyCostInclVatSek,
    total_yearly_cost_sek: finite(input.preview.totalYearlyCostSek) ? input.preview.totalYearlyCostSek : null,
    yearly_vat_included: typeof input.preview.yearlyVatIncluded === 'boolean' ? input.preview.yearlyVatIncluded : undefined,
    pricing_interval: input.preview.pricing_interval as string,
    estimate_method: input.preview.estimate_method as string,
    source_period: input.preview.source_period ?? null,
    source_window: input.preview.source_window ?? null,
    market_data_timestamp: input.preview.market_data_timestamp ?? null,
    is_binding: input.preview.is_binding as boolean,
    settlement: { ...input.preview.settlement },
    assumptions: input.preview.assumptions ?? [],
    market_sources: input.preview.market_sources ?? [],
    market_reference: input.preview.market_reference ?? null,
    pricing_snapshot_schema_version: input.preview.pricing_snapshot_schema_version as string,
    specification: {
      basis: cloneBasis(input.preview.specification?.basis),
      fees: publicQuoteFees(input.preview.specification?.fees),
      canonicalLines: input.preview.specification?.canonicalLines?.map((line) => ({
        code: line.code, name: line.name, quantity: line.quantity, unit: line.unit,
        unitPriceExVat: line.unitPriceExVat, amountExVat: line.amountExVat, amountIncVat: line.amountIncVat,
      })),
    },
  };
  const encoded = base64url(JSON.stringify(quote));
  const unsigned = `${CURRENT_TOKEN_VERSION}.${keyring!.active.kid}.${encoded}`;
  const token = `${unsigned}.${hmac(unsigned, secret)}`;
  return token.length <= MAX_WEBSITE_PRICING_TOKEN_LENGTH ? { token, quote } : null;
}

export function verifyWebsitePricingQuote(
  token: string | null | undefined,
  now = new Date(),
  options: { allowExpired?: boolean } = {},
): PricingQuoteVerification {
  // Compatibility arguments are intentionally ignored: elapsed time never expires a quote.
  void now;
  void options;
  const keyring = quoteKeys();
  if (!keyring) return { ok: false, reason: "not_configured" };
  if (!token || token.length > MAX_WEBSITE_PRICING_TOKEN_LENGTH) return { ok: false, reason: "invalid" };
  const [version, kid, payload, signature, ...rest] = token.split(".");
  const secret = keyring.verification.find((candidate) => candidate.kid === kid)?.key;
  if (!ACCEPTED_TOKEN_VERSIONS.has(version) || !kid || !payload || !signature || rest.length || !secret ||
      !equalSignature(hmac(`${version}.${kid}.${payload}`, secret), signature)) return { ok: false, reason: "invalid" };
  const raw = fromBase64url(payload);
  if (!raw) return { ok: false, reason: "invalid" };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isQuote(parsed)) return { ok: false, reason: "invalid" };
    return { ok: true, quote: parsed };
  } catch { return { ok: false, reason: "invalid" }; }
}

export function quoteToWebsitePricingPreview(quote: WebsitePricingQuote, token?: string): WebsitePricingPreview {
  return {
    resolution_id: quote.resolution_id,
    energy_direction: quote.energy_direction,
    production_pricing: quote.production_pricing,
    start_date: quote.start_date,
    requested_start_mode: quote.requested_start_mode,
    customer_type: quote.customer_type,
    contract: {
      slug: quote.contract.offer_reference,
      offer_reference: quote.contract.offer_reference,
      contract_reference: quote.contract.contract_reference,
      product_code: quote.contract.product_code,
      name: quote.contract.name,
      contractType: quote.contract.contract_type,
    },
    priceArea: quote.price_area_code,
    price_area_code: quote.price_area_code,
    kwh: quote.estimated_monthly_kwh,
    annual_consumption_kwh: quote.annual_consumption_kwh,
    price_option_reference: quote.price_option_reference,
    price_option_terms: quote.price_option_terms,
    area_price_reference: quote.area_price_reference,
    invoice_delivery_method: quote.invoice_delivery_method,
    selected_component_references: quote.selected_component_references,
    mandatory_component_references: quote.mandatory_component_references,
    conditional_component_references: quote.conditional_component_references,
    site_count: quote.site_count,
    pricePerKwhOre: quote.price_per_kwh_ore,
    totalMonthlyCostSek: quote.total_monthly_cost_sek,
    totalMonthlyCostInclVatSek: quote.total_monthly_cost_incl_vat_sek,
    totalYearlyCostSek: quote.total_yearly_cost_sek ?? undefined,
    yearlyVatIncluded: quote.yearly_vat_included,
    specification: quote.specification,
    pricing_snapshot_reference: quote.pricing_snapshot_reference,
    ops_quote_reference: quote.ops_quote_reference,
    public_contract_etag: quote.public_contract_etag,
    publication_revision: quote.publication_revision,
    contract_payload_sha256: quote.contract_payload_sha256,
    legal_bundle_version: quote.legal_bundle_version,
    legal_document_hashes: quote.legal_document_hashes,
    pricing_interval: quote.pricing_interval,
    estimate_method: quote.estimate_method,
    source_period: quote.source_period ?? undefined,
    source_window: quote.source_window,
    market_data_timestamp: quote.market_data_timestamp ?? undefined,
    is_binding: quote.is_binding,
    settlement: { ...quote.settlement },
    assumptions: quote.assumptions,
    market_sources: quote.market_sources,
    market_reference: quote.market_reference,
    pricing_snapshot_schema_version: quote.pricing_snapshot_schema_version,
    valid_until: quote.valid_until,
    pricing_token: token,
    pricing_expires_at: quote.expires_at ?? undefined,
    quote_source: "website",
  };
}

export function validateWebsitePricingQuote(input: {
  token: string | null | undefined;
  pricingSnapshotReference?: string | null;
  contract: OpsPublicContract;
  customerType: WebsiteCustomerType;
  priceAreaCode: WebsitePriceArea;
  estimatedMonthlyKwh: number;
  annualConsumptionKwh: number;
  location: { postalCode: string; city: string; address: string };
  allowExpired?: boolean;
}): { ok: true; quote: WebsitePricingQuote } | { ok: false; reason: string } {
  const verified = verifyWebsitePricingQuote(input.token, new Date(), {
    allowExpired: input.allowExpired,
  });
  if (!verified.ok) return { ok: false, reason: verified.reason === "expired" ? "quote_expired" : verified.reason };
  const { quote } = verified;
  if (quote.version >= 5 && quote.customer_type !== input.customerType) return { ok: false, reason: "quote_customer_type_mismatch" };
  if (quote.contract.offer_reference !== input.contract.offer_reference) return { ok: false, reason: "contract_changed" };
  if (quote.energy_direction !== input.contract.energy_direction) return { ok: false, reason: "energy_direction_changed" };
  if (quote.energy_direction === "production" && !quote.production_pricing) return { ok: false, reason: "production_pricing_missing" };
  if (input.pricingSnapshotReference && quote.pricing_snapshot_reference !== input.pricingSnapshotReference) return { ok: false, reason: "quote_changed" };
  if (quote.price_area_code !== input.priceAreaCode) return { ok: false, reason: "area_changed" };
  if (Math.abs(quote.estimated_monthly_kwh - input.estimatedMonthlyKwh) > 0.001) return { ok: false, reason: "kwh_changed" };
  if (Math.abs(quote.annual_consumption_kwh - input.annualConsumptionKwh) > 0.001) return { ok: false, reason: "annual_kwh_changed" };
  // Use the authenticated token's signing key so rotation preserves existing quotes.
  const fingerprint = pricingLocationFingerprint(input.location, input.token?.split('.')[1]);
  if (!fingerprint || !equalSignature(quote.location_fingerprint, fingerprint)) return { ok: false, reason: "location_changed" };
  return { ok: true, quote };
}
