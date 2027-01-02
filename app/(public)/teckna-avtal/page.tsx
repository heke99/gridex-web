import { validSignerRole } from '@/lib/website/signerRole'
import { readCheckout } from '@/lib/website/orderConfirmation'
import { DYNAMIC_PRICE_ERROR, readDynamicPriceConsent } from '@/lib/website/dynamicPriceConsent'
import { publicMetadata } from '@/lib/seo/publicMetadata'
import { CHECKOUT_STREET_TOO_LONG, normalizeCheckoutStreet } from "@/lib/website/checkoutAddress";
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSupabaseServerActionClient } from "@/lib/supabase/server";
import SignupFlowClient from "@/components/signup/SignupFlowClient";
import CheckoutAttemptRecovery, { type CheckoutRecoveryState } from "@/components/signup/CheckoutAttemptRecovery";
import FaqJsonLd from "@/components/seo/FaqJsonLd";
import FaqList from "@/components/faq/FaqList";
import {
  type SignupSubmissionState,
} from "@/components/signup/CustomerApplicationForm";
import {
  buildOpsCustomerApplicationPayload,
  createExternalApplicationId,
  createExternalCustomerId,
  fetchOpsPublicContractsSnapshot,
  getOpsClientStatus,
  hashIp,
  isOpsError,
  isTransientOpsError,
  submitOpsCustomerApplication,
  assertAcceptedApplication,
  type OpsCustomerApplicationInput,
  type OpsPublicContract,
  type OpsWebsitePowerOfAttorneyInput,
} from "@/lib/ops/client";
import { getGridexApiBaseUrl } from "@/lib/ops/config";
import { GRIDEX_WEBSITE_API_CONTRACT_VERSION } from "@/lib/ops/contract";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { invoiceContactErrors } from "@/lib/website/invoiceContact";
import { lockedLegalDocumentLinks } from "@/lib/website/lockedLegalDocumentLinks";
import type { SignupContractOption } from "@/lib/website/signupContractOption";
import { websitePriceEvidence } from "@/lib/website/priceEvidence";

import {
  validateContractDisplaySnapshot,
  validatePricingPreviewSnapshot,
} from "@/lib/website/snapshotValidation";
import {
  quoteToWebsitePricingPreview,
} from "@/lib/website/pricingQuote";
import {
  lockWebsiteSubmissionOpsPayload,
  prepareWebsiteSubmission,
  submissionPayloadHash,
  updateWebsiteSubmission,
  recordWebsiteSubmissionFailure,
  queueWebsiteSubmissionReconciliation,
  type WebsiteSubmissionUpdateInput,
} from "@/lib/website/submissionStore";
import { ensureCustomerPortalOnboarding, pendingPortalSeed } from "@/lib/customerPortal/onboarding";
import { contractSupportsCustomerType, parseWebsiteCustomerType } from "@/lib/website/customerType";
import { CUSTOMER_CATALOG_PAUSED_NOTICE } from "@/lib/website/customerFacingCopy";
import { PRICE_OPTION_TERMS_UNAVAILABLE, QUOTE_NOTICE_MISSING, websiteCatalogPriceTerms } from "@/lib/website/priceOptionTerms";
import { createWebsiteApplicationResult, recoverWebsiteApplicationReceipt } from "@/lib/website/applicationResultStore";
import { readWebsiteCheckoutContext } from "@/lib/website/checkoutContextStore";
import { isPublicContractReady } from "@/lib/website/publicContractDisplay";
import { loadWebsitePublicContractFeed, logWebsitePublicContractFeedError } from "@/lib/website/publicContractFeed";
import { sanitizePricingComponentsBeforeAreaResolution } from "@/lib/website/publicPricingVisibility";
import { validateCanonicalWebsiteQuote } from "@/lib/website/canonicalQuoteValidation";
import {
  digitsOnly,
  isValidSwedishOrganizationNumber,
  isValidSwedishPersonalNumber,
  normalizePhoneToE164,
} from "@/lib/website/signupValidation";
import { isStrictCalendarDate } from "@/lib/website/businessDate";
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from "@/lib/website/requestedStart";
import { matchesGridexWebsiteCheckoutPolicy } from "@/lib/website/checkoutPolicy";
import { checkoutFaqItems } from "@/lib/content/faq";
import {
  consumptionProfileMatchesMonthlyKwh,
  normalizeWebsiteConsumptionProfile,
} from "@/lib/website/consumptionEstimator";

export const dynamic = "force-dynamic";

export const metadata: Metadata = publicMetadata({
  title: "Teckna elavtal – Gridex",
  description:
    "Teckna elavtal hos Gridex. Välj avtal, granska pris och avgifter, godkänn villkor och få bekräftelse på nästa steg.",
  alternates: { canonical: "https://gridex.se/teckna-avtal" },
});

type PageParams = {
  offer?: string;
  checkout?: string;
  error?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
};

function normalizeText(value: FormDataEntryValue | null): string {
  return String(value || "").trim();
}

function normalizeEmail(value: FormDataEntryValue | null): string {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function getClientIpFromHeaders(h: Headers): string | null {
  const xff = h.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }

  const xrip = h.get("x-real-ip");
  if (xrip) return xrip.trim();

  return null;
}

function legalDocumentOrigin(): string | null {
  try {
    return new URL(getGridexApiBaseUrl()).origin;
  } catch {
    return null;
  }
}

function toSignupContractOption(item: OpsPublicContract): SignupContractOption {
  const terms = websiteCatalogPriceTerms(item);
  return {
    name: item.name,
    value: item.offer_reference,
    offerReference: item.offer_reference,
    channel: item.channel,
    customerType: item.customer_type,
    productCode: item.product_code ?? null,
    type: item.type,
    dynamicPriceRequired: item.dynamicPriceRequired,
    energyDirection: item.energy_direction,
    productionPricing: item.production_pricing,
    monthlyFeeSek: item.monthly_fee_sek,
    invoiceFeeSek: null,
    markupOrePerKwh: item.markup_ore_per_kwh,
    variableMarkupOrePerKwh: item.variable_markup_ore_per_kwh,
    fixedPriceOrePerKwh: item.type === "fixed" ? null : item.fixed_price_ore_per_kwh,
    monthlyFixedPriceSek: item.monthly_fixed_price_sek ?? null,
    elcertOrePerKwh: item.elcert_ore_per_kwh ?? null,
    portfolioPriceOrePerKwh: null,
    vatRate: item.vat_rate ?? null,
    pricingModel: item.pricing_model ?? null,
    spotShare: item.spot_share ?? null,
    portfolioShare: item.portfolio_share ?? null,
    pricingVisibility: item.pricing_visibility ?? {},
    pricingComponents: sanitizePricingComponentsBeforeAreaResolution(item.pricing_components, item.type)
      .filter((component) => component.website_card_visible),
    validFrom: item.valid_from ?? null,
    validTo: item.valid_to ?? null,
    bindingPeriodMonths: terms.bindingMonths,
    noticePeriodDays: terms.noticeDays,
    noticePeriodMonths: terms.noticeMonths,
    automaticRenewal: terms.autoRenew,
    ...(terms.allBlocked && { priceTermsBlocked: true }),
    included: item.included ?? null,
    excluded: item.excluded ?? null,
    startInfo: item.start_info ?? null,
    customerTypes: item.customer_types ?? null,
    termsVersion: item.terms_version ?? null,
    termsVersionId: item.terms_version_id ?? null,
    termsUrl: item.terms_url ?? null,
    privacyPolicyVersion: item.privacy_policy_version ?? null,
    privacyPolicyVersionId: item.privacy_policy_version_id ?? null,
    privacyPolicyUrl: item.privacy_policy_url ?? null,
    cancellationRightVersion: item.cancellation_right_version ?? null,
    withdrawalVersionId: item.withdrawal_version_id ?? null,
    withdrawalUrl: item.withdrawal_url ?? null,
    powerOfAttorneyVersion: item.power_of_attorney_version ?? null,
    powerOfAttorneyVersionId: item.power_of_attorney_version_id ?? null,
    powerOfAttorneyUrl: item.power_of_attorney_url ?? null,
    powerOfAttorneyRequired: item.power_of_attorney_required ?? false,
    priceTermsVersion: item.price_terms_version ?? null,
    priceTermsVersionId: item.price_terms_version_id ?? null,
    priceTermsUrl: item.price_terms_url ?? null,
    legalRequirements: item.legal_requirements ?? [],
    legal: item.legal,
  };
}

function selectedContractFromParams(
  contracts: OpsPublicContract[],
  params: PageParams,
): OpsPublicContract | null {
  const offerReference = params.offer?.trim();
  if (!offerReference) return contracts[0] ?? null;
  return (
    contracts.find((contract) => contract.offer_reference === offerReference) ??
    null
  );
}

function errorText(code?: string) {
  switch (code) {
    case "validation":
      return "Kontrollera obligatoriska uppgifter och försök igen.";
    case "order_confirmation_invalid":
      return "Villkoren har ändrats. Läs de nya villkoren och godkänn beställningen igen.";
    case "order_terms_unavailable":
      return "Villkoren kunde inte hämtas. Försök igen.";
    case "dynamic_price_consent_required":
      return DYNAMIC_PRICE_ERROR;
    case "consent":
      return "Du behöver godkänna villkor, prisvillkor och övriga obligatoriska godkännanden för att teckna elavtal.";
    case "legal_changed":
      return "Villkoren har ändrats. Räkna om priset och godkänn de aktuella villkoren.";
    case "legal_config":
      return "Avtalet kan inte tecknas online just nu. Kontakta kundservice så hjälper vi dig.";
    case "honeypot":
      return "Teckningen kunde inte skickas. Kontrollera uppgifterna och försök igen.";
    case "not_configured":
      return "Teckning online är inte aktiverad just nu.";
    case "ops_auth":
      return "Teckningen är inte rätt kopplad just nu. Kontakta kundservice så hjälper vi dig.";
    case "portal_auth_required":
      return "Kundansökan kunde inte verifieras mot Gridex just nu. Försök igen eller kontakta kundservice.";
    case "ops_validation":
      return "Vi kunde inte skicka teckningen just nu. Kontrollera att uppgifterna är ifyllda och försök igen.";
    case "idempotency_retry_failed":
      return "Vi kunde inte skicka teckningen just nu. Försök igen om en stund eller kontakta kundservice så hjälper vi dig.";
    case "idempotency_mismatch":
    case "idempotency_conflict":
      return "Ansökan kunde inte återupptas eftersom uppgifterna har ändrats. Granska uppgifterna och skicka igen.";
    case "idempotency_in_progress":
      return "Samma teckning behandlas redan. Vänta en kort stund och kontrollera din e-post innan du försöker igen.";
    case "duplicate_application":
      return "En motsvarande teckning finns redan. Kontrollera e-post och Mina sidor eller kontakta kundservice innan du skickar en ny.";
    case "application_business_conflict":
      return "En befintlig ansökan krockar med den här teckningen. Vi behandlar den inte som en ny lyckad teckning. Kontrollera e-post eller kontakta kundservice med dina uppgifter.";
    case "auth_email_mismatch":
      return "Bekräfta att teckningen ska använda en annan e-postadress än kontot du är inloggad på.";
    case "portal_contract":
      return "Mina sidor-kopplingen är tillfälligt blockerad av API-kontraktet. Kontakta kundservice så hjälper vi dig att slutföra teckningen.";
    case "ops_unavailable":
      return "Vi kunde inte teckna just nu. Försök igen om en stund eller kontakta kundservice.";
    case "submission_outcome_unknown":
      return "Vi väntar på besked om din teckning. Prova igen med samma uppgifter om en stund för att återuppta samma försök.";
    case "live_disabled":
      return "Teckning online är inte aktiverad just nu.";
    case "invalid_link":
      return "Teckningslänken innehåller flera värden för samma val. Välj avtal igen nedan.";
    case "offer":
      return "Valt avtal kunde inte verifieras. Välj ett aktuellt avtal och försök igen.";
    case "snapshot":
      return "Vi kunde inte verifiera avtalssammanfattningen just nu. Uppdatera sidan och försök igen.";
    case "price_snapshot":
      return "Prisberäkningen saknas. Räkna priset innan du tecknar.";
    case "price_changed":
      return "Det valda avtalet kunde inte verifieras automatiskt. Försök skicka teckningen igen.";
    case "area_mismatch":
      return "Vi kunde inte bekräfta elområdet för adressen. Kontrollera adressen och försök igen.";
    case "resolution_expired":
      return "Adressen behöver kontrolleras igen innan avtalet kan tecknas.";
    case "quote_expired":
      return "Prisunderlaget kunde inte uppdateras automatiskt. Försök skicka teckningen igen.";
    case "market_price_stale":
      return "Ett aktuellt marknadspris kan inte hämtas just nu.";
    case "missing_scope":
      return "Webbplatsens API-nyckel saknar behörighet för denna funktion.";
    case "customer_type":
      return "Det valda avtalet är inte tillgängligt för den valda kundtypen. Välj ett aktuellt avtal.";
    case "rate_limit":
      return "För många försök på kort tid. Vänta en stund och försök igen.";
    default:
      return null;
  }
}

type OpsSignupFailureCode = Parameters<typeof errorText>[0];

type OpsErrorContext = {
  code: string;
  stage: string;
  field: string;
  previousStatus: string;
  previousErrorStage: string;
  previousErrorCode: string;
  previousErrorMessage: string;
  requestId: string;
  applicationNumber: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringFromRecord(
  record: Record<string, unknown> | null,
  keys: string[],
): string {
  if (!record) return "";
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function opsErrorContext(error: unknown): OpsErrorContext {
  if (!isOpsError(error)) {
    return {
      code: "",
      stage: "",
      field: "",
      previousStatus: "",
      previousErrorStage: "",
      previousErrorCode: "",
      previousErrorMessage: "",
      requestId: "",
      applicationNumber: "",
    };
  }

  const details = asRecord((error as { details?: unknown }).details);
  const nestedError = asRecord(details?.error);
  const nestedDetails = asRecord(details?.details);

  return {
    code:
      stringFromRecord(details, ["code", "error_code", "errorCode"]) ||
      stringFromRecord(nestedError, ["code", "error_code", "errorCode"]),
    stage:
      stringFromRecord(details, ["error_stage", "stage", "errorStage"]) ||
      stringFromRecord(nestedError, ["stage", "error_stage", "errorStage"]),
    field:
      stringFromRecord(details, ["field"]) ||
      stringFromRecord(nestedError, ["field"]),
    previousStatus: stringFromRecord(nestedDetails, [
      "previous_status",
      "previousStatus",
    ]),
    previousErrorStage: stringFromRecord(nestedDetails, [
      "previous_error_stage",
      "previousErrorStage",
    ]),
    previousErrorCode: stringFromRecord(nestedDetails, [
      "previous_error_code",
      "previousErrorCode",
    ]),
    previousErrorMessage: stringFromRecord(nestedDetails, [
      "previous_error_message",
      "previousErrorMessage",
    ]),
    requestId:
      stringFromRecord(details, ["request_id", "requestId"]) ||
      stringFromRecord(nestedError, ["request_id", "requestId"]),
    applicationNumber: stringFromRecord(nestedDetails, [
      "application_number",
      "applicationNumber",
    ]),
  };
}

function opsErrorCode(error: unknown, operation = "customer application"): OpsSignupFailureCode {
  if (!isOpsError(error)) return "ops_unavailable";

  const context = opsErrorContext(error);
  console.error(`[website signup] OPS ${operation} failed`, {
    status: error.status,
    message: error.message,
    code: context.code || null,
    stage: context.stage || null,
    previous_error_stage: context.previousErrorStage || null,
    previous_error_code: context.previousErrorCode || null,
    request_id: context.requestId || null,
    application_number: context.applicationNumber || null,
  });

  if (context.code === "order_confirmation_invalid" || context.code === "dynamic_price_consent_required") return context.code;
  if (/customer_portal_identity_required/i.test(context.code)) return "portal_auth_required";
  if (/customer_portal_identity_(invalid|mismatch)|ops_customer_application_portal_identity_contract_unsupported/i.test(context.code))
    return "portal_contract";
  if (error.status === 503) return "live_disabled";
  if (error.status === 401) return "ops_auth";
  if (error.status === 403) {
    if (/missing_scope|scope/i.test(context.code)) return "missing_scope";
    return "ops_auth";
  }
  if (error.status === 400) return "ops_validation";
  if (error.status === 409) {
    if (/legal_bundle_version_mismatch|legal_acceptance_document_mismatch|offer_legal_version_mismatch|power_of_attorney_offer_version_mismatch/i.test(context.code)) return "legal_changed";
    if (/idempotency_conflict/i.test(context.code)) return "idempotency_conflict";
    if (/idempotency_key_payload_mismatch|idempotency.*mismatch/i.test(context.code)) return "idempotency_mismatch";
    if (/idempotency_in_progress|application_business_in_progress/i.test(context.code)) return "idempotency_in_progress";
    if (/quote_already_consumed|quote_consumed/i.test(context.code)) return "duplicate_application";
    if (/quote_revoked|offer_unavailable|contract_not_orderable|publication_withdrawn/i.test(context.code)) return "offer";
    if (/quote_reference_(?:invalid|mismatch)|quote_validation_failed|price_reference_invalid|resolution_mismatch|quote_start_date_mismatch|quote_customer_type_mismatch/i.test(context.code)) return "price_changed";
    if (/application_business_conflict|business_conflict/i.test(context.code)) return "application_business_conflict";
    if (/duplicate/i.test(context.code)) return "duplicate_application";
    if (context.code === "idempotent_failed") return "idempotency_retry_failed";
    if (/public_contract|offer|contract/i.test(context.code)) return "offer";
    return "ops_unavailable";
  }
  if (/resolution_expired/i.test(context.code)) return "resolution_expired";
  if (/quote_expired/i.test(context.code)) return "quote_expired";
  if (/market_price_stale/i.test(context.code)) return "market_price_stale";
  if (error.status === 422) {
    if (/public_contract|offer|contract/i.test(context.code)) return "offer";
    if (/legal|consent|power_of_attorney|price_terms/i.test(context.code))
      return "consent";
    return "ops_validation";
  }

  return "ops_unavailable";
}

function opsFieldFailure(error: unknown): Pick<SignupSubmissionState, "step" | "fieldErrors"> {
  const context = opsErrorContext(error);
  if (context.code === "order_confirmation_invalid") return { step: 1 };
  if (context.code === "dynamic_price_consent_required") return { step: 1, fieldErrors: { legal: DYNAMIC_PRICE_ERROR } };
  const key = `${context.field} ${context.code} ${context.stage}`.toLowerCase();
  if (/requested.*date|start.*date|date_invalid|timestamp_invalid/.test(key)) {
    return { step: 0, fieldErrors: { requested_start_date: "Kontrollera önskat startdatum." } };
  }
  if (/personal.*number|signer.*identity/.test(key)) {
    return { step: 0, fieldErrors: { personal_number: "Kontrollera personnumret för personen som skriver under." } };
  }
  if (/organization.*number/.test(key)) {
    return { step: 0, fieldErrors: { organization_number: "Kontrollera organisationsnumret." } };
  }
  if (/email/.test(key)) return { step: 0, fieldErrors: { email: "Kontrollera e-postadressen." } };
  if (/phone/.test(key)) return { step: 0, fieldErrors: { phone: "Kontrollera telefonnumret." } };
  if (/facility|metering|site|address|postal|city|price_area/.test(key)) {
    return { step: 0, fieldErrors: { pricing: "Kontrollera adressen och försök igen." } };
  }
  if (/legal_bundle_version_mismatch|legal_acceptance_document_mismatch|offer_legal_version_mismatch|power_of_attorney_offer_version_mismatch/.test(key)) {
    return { step: 1, fieldErrors: { legal: "Villkoren har uppdaterats. Uppdatera sidan och godkänn de aktuella dokumenten igen." } };
  }
  if (/legal|consent|power_of_attorney|price_terms|terms|withdrawal/.test(key)) {
    return { step: 1, fieldErrors: { legal: "Kontrollera villkoren och de obligatoriska godkännandena." } };
  }
  return { step: 1 };
}
function safePortalStatus(value: unknown): string {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 80)
    : "skipped";
}

function parseOptionalNumber(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizePostalCodeForApplication(value: string): string {
  return digitsOnly(value).slice(0, 5);
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidSwedishPostalCode(value: string): boolean {
  return /^\d{5}$/.test(value);
}

function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value.trim(),
    );
}

function parseJsonSnapshot(value: string): Record<string, unknown> | null {
  if (!value.trim()) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function sameContractSnapshot(
  offer: OpsPublicContract,
  snapshot: Record<string, unknown> | null,
): boolean {
  return validateContractDisplaySnapshot(offer, snapshot).ok;
}

function sameEmail(left: string | null | undefined, right: string): boolean {
  return Boolean(
    left && left.trim().toLowerCase() === right.trim().toLowerCase(),
  );
}

function publicApplicationMessage(
  value: Record<string, unknown> | null | undefined,
): string | null {
  const message = value?.message;
  return typeof message === "string" && message.trim()
    ? message.trim().slice(0, 500)
    : null;
}

function signerNameForApplication(input: {
  firstName: string;
  lastName: string;
}): string | null {
  return (
    [input.firstName, input.lastName]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(" ") || null
  );
}

async function getCurrentPortalAuth() {
  try {
    const supabase = await createSupabaseServerActionClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return null;
    const { data: profile } = await supabase
      .from("customer_profiles")
      .select("external_customer_id")
      .eq("user_id", user.id)
      .maybeSingle<{ external_customer_id: string | null }>();
    return {
      id: user.id,
      email: user.email ?? null,
      externalCustomerId: profile?.external_customer_id ?? null,
    };
  } catch {
    return null;
  }
}

export default async function TecknaPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const rawParams = (await searchParams) ?? {};
  if (Array.isArray(rawParams.offer) || Array.isArray(rawParams.checkout)) {
    redirect("/teckna-avtal?error=invalid_link");
  }
  const params: PageParams = {
    offer: rawParams.offer,
    checkout: rawParams.checkout,
    error: typeof rawParams.error === "string" ? rawParams.error : undefined,
    utm_source: typeof rawParams.utm_source === "string" ? rawParams.utm_source : undefined,
    utm_medium: typeof rawParams.utm_medium === "string" ? rawParams.utm_medium : undefined,
    utm_campaign: typeof rawParams.utm_campaign === "string" ? rawParams.utm_campaign : undefined,
  };
  const status = getOpsClientStatus();
  const catalog = status.configured
    ? loadWebsitePublicContractFeed({ context: "website signup" }).then(
        ({ contracts, snapshot }) => ({
          contracts,
          loadError: snapshot.stale ? CUSTOMER_CATALOG_PAUSED_NOTICE : null,
        }),
        (error: unknown) => {
          logWebsitePublicContractFeedError("website signup", error);
          return { contracts: [], loadError: "Vi kunde inte hämta aktuella elavtal just nu." };
        },
      )
    : { contracts: [], loadError: "Teckning online är inte tillgänglig just nu." };
  const restoredCheckout = params.checkout
    ? readWebsiteCheckoutContext(params.checkout).catch((error) => {
        console.error("[website signup] checkout context read failed", error);
        return null;
      })
    : null;

  const [{ contracts, loadError }, checkoutContext, currentAuth] = await Promise.all([
    catalog,
    restoredCheckout,
    getCurrentPortalAuth(),
  ]);
  // Datumet från appen är enbart ett förval. Den vanliga offerten, villkoren
  // och kundens underskrift krävs även för den nya adressen.
  const moveStart = !params.checkout && !params.offer && typeof rawParams.inflytt === "string"
    ? parseRequestedStartSelection({ mode: "specific_date", requestedDate: rawParams.inflytt })
    : null;
  const moveInDate = moveStart?.ok ? moveStart.value.requestedDate : null;
  const requestedOffer = params.offer?.trim() || null;
  const requestedOfferExists = requestedOffer
    ? contracts.some((contract) => contract.offer_reference === requestedOffer)
    : true;
  const restoredCheckoutContract = checkoutContext
    ? contracts.find((contract) => contract.offer_reference === checkoutContext.selectedOffer) ?? null
    : null;
  const savedQuote = checkoutContext?.quoteContext;
  const savedStart = savedQuote?.requested_start_mode === "specific_date"
    ? parseRequestedStartSelection({ mode: savedQuote.requested_start_mode, requestedDate: savedQuote.requested_start_date })
    : null;
  const savedStartExpired = savedStart?.ok === false && savedStart.code === "requested_start_date_past";
  const checkoutContextUsable = checkoutContext && !savedStartExpired && restoredCheckoutContract &&
    contractSupportsCustomerType(restoredCheckoutContract.customer_types, checkoutContext.customerType)
    ? checkoutContext
    : null;
  // Next captures the action's arguments during rendering, before its guards run.
  const savedResolutionToken = checkoutContextUsable?.quoteContext.resolution_token;
  const savedPricingToken = checkoutContextUsable?.pricingPreview?.pricing_token;
  const savedCurrentResolutionToken = checkoutContextUsable?.quoteContext.current_resolution_token;
  const selectedContract = restoredCheckoutContract ?? selectedContractFromParams(
    contracts,
    requestedOfferExists ? params : { ...params, offer: undefined },
  );
  const initialCustomerType = checkoutContextUsable?.customerType ?? (
    selectedContract &&
    !contractSupportsCustomerType(selectedContract.customer_types, "private") &&
    contractSupportsCustomerType(selectedContract.customer_types, "business")
      ? "business"
      : "private"
  );
  const signupOptions = contracts.map(toSignupContractOption);
  const selectedValue = selectedContract?.offer_reference ?? "";
  const signupReturnPath = `/teckna-avtal${params.checkout ? `?checkout=${encodeURIComponent(params.checkout)}` : params.offer ? `?offer=${encodeURIComponent(params.offer)}` : moveInDate ? `?inflytt=${moveInDate}` : ''}`;
  const pageError =
    errorText(params.error) ??
    (params.checkout && !checkoutContext
      ? "Checkout-länken kunde inte återställas. Öppna prissteget igen för att återuppta teckningen."
      : null) ??
    (savedStartExpired || (moveStart?.ok === false && moveStart.code === "requested_start_date_past") ? PAST_REQUESTED_START_MESSAGE : null) ??
    (moveStart?.ok === false ? "Välj ett giltigt inflyttningsdatum." : null) ??
    (checkoutContext && !checkoutContextUsable ? errorText("price_changed") : null) ??
    (requestedOffer && !requestedOfferExists ? errorText("offer") : null);
  const canSubmit =
    status.configured &&
    status.liveSignupEnabled &&
    !loadError &&
    contracts.length > 0;

  async function submitApplicationAction(
    _previousState: SignupSubmissionState,
    formData: FormData,
  ): Promise<SignupSubmissionState> {
    "use server";

    const fail = (
      code: Parameters<typeof errorText>[0],
      options: Omit<SignupSubmissionState, "errorMessage"> = {},
    ): SignupSubmissionState => ({
      errorMessage:
        errorText(code) ??
        "Teckningen kunde inte skickas just nu. Försök igen.",
      ...(code === "legal_changed" ? { legalRefresh: { blockedVersion: normalizeText(formData.get("legal_bundle_version")) } } : {}),
      ...(code === "order_confirmation_invalid" || code === "order_terms_unavailable" ? { orderRefresh: crypto.randomUUID() } : {}),
      ...options,
    });
    const currentStatus = getOpsClientStatus();
    if (!currentStatus.configured) return fail("not_configured");
    if (!currentStatus.liveSignupEnabled) return fail("live_disabled");

    const h = await headers();
    const ip = getClientIpFromHeaders(h);
    const userAgent = h.get("user-agent");
    const rate = await checkRateLimit(`signup:${ip ?? "unknown"}`, {
      limit: 8,
      windowMs: 15 * 60 * 1000,
    });
    if (!rate.allowed) return fail("rate_limit");

    const honeypot = normalizeText(formData.get("company_website"));
    if (honeypot) return fail("honeypot");

    const selectedOffer = normalizeText(formData.get("selected_offer"));
    if (!selectedOffer) return fail("offer");
    const customerType = parseWebsiteCustomerType(normalizeText(formData.get("customer_type")));
    if (!customerType) {
      return fail("validation", {
        step: 0,
        fieldErrors: { customer_type: "customer_type måste vara private eller business." },
      });
    }
    const firstName = normalizeText(formData.get("first_name"));
    const lastName = normalizeText(formData.get("last_name"));
    const companyName = normalizeText(formData.get("company_name"));
    const personalNumber = normalizeText(formData.get("personal_number"));
    const organizationNumber = normalizeText(
      formData.get("organization_number"),
    );
    const companySignerRole = normalizeText(formData.get("company_signer_role"));
    const companySignerAuthorized =
      customerType === "business" && formData.getAll("company_signer_authorized_v1").length === 1 &&
      formData.get("company_signer_authorized_v1") === "on";
    const differentEmailConfirmed =
      String(formData.get("different_email_confirmed") || "") === "on";
    const email = normalizeEmail(formData.get("email"));
    const phoneInput = normalizeText(formData.get("phone"));
    const phone = normalizePhoneToE164(phoneInput);
    const address = normalizeCheckoutStreet(formData.get("address"));
    if (address === null) {
      return {
        ...fail("validation", { step: 0, fieldErrors: { address: CHECKOUT_STREET_TOO_LONG } }),
        errorMessage: CHECKOUT_STREET_TOO_LONG,
      };
    }
    const postalCode = normalizePostalCodeForApplication(
      normalizeText(formData.get("postal_code")),
    );
    const city = normalizeText(formData.get("city"));
    const legacySeparateBilling = formData.has("billing_same_as_contact") && formData.get("billing_same_as_contact") !== "on";
    const separateInvoiceEmail = (formData.get("separate_invoice_email") ?? (legacySeparateBilling ? "on" : "")) === "on";
    const separateBillingAddress = (formData.get("separate_billing_address") ?? (legacySeparateBilling ? "on" : "")) === "on";
    const invoiceFields = {
      invoice_email: normalizeEmail(formData.get("invoice_email")),
      billing_street: normalizeText(formData.get("billing_street")),
      billing_postal_code: normalizeText(formData.get("billing_postal_code")),
      billing_city: normalizeText(formData.get("billing_city")),
      billing_country: normalizeText(formData.get("billing_country")).toUpperCase(),
    };
    const billingErrors = invoiceContactErrors(invoiceFields, separateInvoiceEmail, separateBillingAddress);
    if (Object.keys(billingErrors).length) {
      return fail("validation", { step: 0, fieldErrors: billingErrors });
    }
    const invoiceEmail = separateInvoiceEmail ? invoiceFields.invoice_email : email;
    const billingStreet = separateBillingAddress ? invoiceFields.billing_street : address;
    const billingPostalCode = separateBillingAddress ? invoiceFields.billing_postal_code.replace(/\s/g, "") : postalCode;
    const billingCity = separateBillingAddress ? invoiceFields.billing_city : city;
    const billingCountry = separateBillingAddress ? invoiceFields.billing_country : "SE";
    const facilityId = normalizeText(formData.get("facility_id"));
    const meteringPointId = normalizeText(formData.get("metering_point_id"));
    const readingFrequency = normalizeText(formData.get("reading_frequency"));
    const measurementType = normalizeText(formData.get("measurement_type"));
    const installationDate = normalizeText(formData.get("installation_date"));
    const currentSupplierName = normalizeText(formData.get("current_supplier_name"));
    const currentSupplierOrgNumber = normalizeText(formData.get("current_supplier_org_number"));
    const currentSupplierEdielId = normalizeText(formData.get("current_supplier_ediel_id"));
    const currentSupplierUnknown =
      String(formData.get("current_supplier_unknown") || "") === "on";
    const requestedStart = parseRequestedStartSelection({
      mode: normalizeText(formData.get("requested_start_mode")),
      requestedDate: normalizeText(formData.get("requested_start_date")),
    });
    if (!requestedStart.ok) {
      return fail("validation", {
        step: 0,
        fieldErrors: {
          [requestedStart.code === "requested_start_mode_invalid" ? "requested_start_mode" : "requested_start_date"]:
            requestedStart.code === "requested_start_date_past" ? PAST_REQUESTED_START_MESSAGE : requestedStart.code,
        },
      });
    }
    const requestedStartMode = requestedStart.value.mode;
    const requestedStartDate = requestedStart.value.requestedDate ?? "";

    let liveContracts: OpsPublicContract[];
    try {
      ({ contracts: liveContracts } = await fetchOpsPublicContractsSnapshot(null, { allowStaleFallback: false }));
    } catch (error) {
      logWebsitePublicContractFeedError("website signup submit", error);
      return fail(isTransientOpsError(error) ? "ops_unavailable" : "offer");
    }
    const offer = liveContracts.find(
      (contract) =>
        contract.offer_reference === selectedOffer && isPublicContractReady(contract),
    );

    if (!offer) return fail("offer");
    if (!contractSupportsCustomerType(offer.customer_types, customerType)) {
      return fail("customer_type");
    }

    // The browser pins the exact immutable internal bundle version it displayed.
    // The external OPS API, however, must receive the tenant-scoped opaque
    // legal_bundle_reference. Keeping these two identities separate prevents
    // stale-consent races without leaking an internal identifier into the write contract.
    const submittedLegalBundleVersionId = normalizeText(
      formData.get("legal_bundle_version"),
    );
    const legalBundleVersionId = offer.legal.legal_bundle_version_id;
    const legalBundleReference = offer.legal.legal_bundle_reference;
    const legalRequirements = offer.legal.customer_documents ?? [];
    const unsupportedLegalRequirements = legalRequirements.filter((requirement) =>
      !["accept", "acknowledge"].includes(requirement.acceptance_mode) ||
      requirement.legal_bundle_version_id !== legalBundleVersionId ||
      requirement.required !== true ||
      !(
        requirement.label &&
        requirement.description &&
        requirement.document_reference &&
        requirement.document_version &&
        requirement.document_hash &&
        requirement.module_keys.length > 0 &&
        requirement.source_document_ids.length > 0
      ),
    );
    if (
      offer.legal.immutable !== true ||
      !legalBundleVersionId ||
      !legalBundleReference ||
      legalRequirements.length < 1 ||
      legalRequirements.length > 3 ||
      unsupportedLegalRequirements.length > 0
    ) {
      console.error("[website signup] immutable contract legal snapshot is unsupported", {
        offer_reference: offer.offer_reference,
        legal_bundle_reference: legalBundleReference,
        legal_bundle_version_id: legalBundleVersionId,
        immutable: offer.legal.immutable,
        unsupported_requirements: unsupportedLegalRequirements.map(
          (requirement) => requirement.requirement_code,
        ),
      });
      return fail("legal_config", { step: 1 });
    }
    if (
      !submittedLegalBundleVersionId ||
      submittedLegalBundleVersionId !== legalBundleVersionId
    ) {
      console.warn("[website signup] legal bundle changed after customer review", {
        offer_reference: offer.offer_reference,
        submitted_bundle_version_id: submittedLegalBundleVersionId || null,
        current_bundle_version_id: legalBundleVersionId,
        legal_bundle_reference: legalBundleReference,
      });
      return fail("legal_changed", {
        step: 0,
        legalRefresh: { contract: toSignupContractOption(offer) },
      });
    }
    const legalConsents = Object.fromEntries(
      legalRequirements.map((requirement) => [
        requirement.requirement_code,
        String(formData.get(`legal_acceptance:${requirement.requirement_code}`) || "") === "on",
      ]),
    );
    const missingRequiredConsent = legalRequirements.some(
      (requirement) => requirement.required && legalConsents[requirement.requirement_code] !== true,
    );
    const legalEvidenceSnapshot = {
      offer_reference: offer.offer_reference,
      bundle_reference: legalBundleReference,
      bundle_version_id: legalBundleVersionId,
      // Kept for stored website-submission compatibility. It remains the exact
      // internal immutable version id the browser reviewed, not the API write reference.
      bundle_version: legalBundleVersionId,
      requirements: legalRequirements.map((requirement) => ({
        ...requirement,
        accepted: legalConsents[requirement.requirement_code] === true,
      })),
    };
    const powerOfAttorneyRequirement = legalRequirements.find(
      (requirement) => requirement.requirement_code === "power_of_attorney",
    );
    const powerOfAttorneyRequired = powerOfAttorneyRequirement?.required === true;
    if (powerOfAttorneyRequirement
      ? lockedLegalDocumentLinks(offer.legal, powerOfAttorneyRequirement, legalDocumentOrigin()).length === 0
      : offer.power_of_attorney_required === true
    ) {
      return fail("legal_config", {
        step: 1,
        fieldErrors: { legal: "Fullmakten för den här avtalsversionen går inte att öppna. Kontakta kundservice för hjälp med teckningen." },
      });
    }
    const acceptPowerOfAttorney = legalConsents.power_of_attorney === true;
    // Only the primary version of the exact accepted requirement can authorize the signer.
    const groupedPowerOfAttorneyDocumentId = powerOfAttorneyRequirement?.primary_document_id;
    const powerOfAttorneyTextVersionId = isUuid(groupedPowerOfAttorneyDocumentId) &&
      powerOfAttorneyRequirement?.source_document_ids.includes(groupedPowerOfAttorneyDocumentId)
      ? groupedPowerOfAttorneyDocumentId : null;
    if (acceptPowerOfAttorney && !powerOfAttorneyTextVersionId) return fail("legal_config", { step: 1 });

    const hasIdentity =
      customerType === "business"
        ? Boolean(
            companyName &&
              organizationNumber &&
              firstName &&
              lastName &&
              personalNumber &&
              validSignerRole(companySignerRole) &&
              companySignerAuthorized,
          )
        : Boolean(firstName && lastName && personalNumber);

    const invalidBaseFields =
      !email ||
      !isValidEmail(email) ||
      !phone ||
      !address ||
      !isValidSwedishPostalCode(postalCode) ||
      !city ||
      (installationDate && !isStrictCalendarDate(installationDate)) ||
      (currentSupplierUnknown &&
        Boolean(
          currentSupplierName ||
          currentSupplierOrgNumber ||
          currentSupplierEdielId,
        )) ||
      !hasIdentity ||
      (customerType === "business" &&
        !isValidSwedishOrganizationNumber(organizationNumber)) ||
      !isValidSwedishPersonalNumber(personalNumber);

    if (invalidBaseFields) {
      return fail("validation", {
        step: 0,
        fieldErrors: {
          form: "Kontrollera namn, identitetsnummer, kontaktuppgifter och startdatum.",
        },
      });
    }

    const currentAuth = await getCurrentPortalAuth();
    const authenticatedEmailMismatch = Boolean(
      currentAuth?.email && !sameEmail(currentAuth.email, email),
    );
    if (authenticatedEmailMismatch && !differentEmailConfirmed) {
      return fail("auth_email_mismatch", {
        step: 0,
        fieldErrors: {
          different_email_confirmed:
            "Bekräfta den andra e-postadressen eller använd e-posten för ditt inloggade konto.",
        },
      });
    }

    const dynamicConsent = readDynamicPriceConsent(offer.dynamicPriceRequired === true, formData);
    if (!dynamicConsent) return fail("dynamic_price_consent_required", { step: 1 });
    if (missingRequiredConsent) {
      return fail("consent", { step: 1 });
    }

    if (!isPublicContractReady(offer)) {
      console.error("[website signup] selected offer failed public contract validation", {
        offer_reference: offer.offer_reference,
        terms_version_id: offer.terms_version_id ?? null,
        privacy_policy_version_id: offer.privacy_policy_version_id ?? null,
        withdrawal_version_id: offer.withdrawal_version_id ?? null,
        price_terms_version_id: offer.price_terms_version_id ?? null,
        power_of_attorney_required: powerOfAttorneyRequired,
        power_of_attorney_version_id: offer.power_of_attorney_version_id ?? null,
      });
      return fail("legal_config", { step: 1 });
    }

    const pricingPreviewSnapshot = parseJsonSnapshot(
      normalizeText(formData.get("pricing_preview_snapshot")),
    );
    const contractDisplaySnapshot = parseJsonSnapshot(
      normalizeText(formData.get("contract_display_snapshot")),
    );
    if (!contractDisplaySnapshot) {
      return fail("snapshot", { step: 1 });
    }
    if (!sameContractSnapshot(offer, contractDisplaySnapshot)) {
      console.warn("[website signup] contract display snapshot mismatch", {
        offer_reference: offer.offer_reference,
      });
      return fail("snapshot", { step: 1 });
    }

    const estimatedMonthlyKwh = parseOptionalNumber(
      normalizeText(formData.get("estimated_monthly_kwh")),
    );
    const annualConsumptionKwh = parseOptionalNumber(
      normalizeText(formData.get("annual_consumption_kwh")),
    );
    const consumptionProfile = normalizeWebsiteConsumptionProfile(
      parseJsonSnapshot(normalizeText(formData.get("consumption_profile"))),
    );
    if (
      !estimatedMonthlyKwh ||
      estimatedMonthlyKwh < 1 ||
      estimatedMonthlyKwh > 200000 ||
      !annualConsumptionKwh ||
      annualConsumptionKwh < 1 ||
      annualConsumptionKwh > 2_400_000 ||
      !consumptionProfile ||
      !consumptionProfileMatchesMonthlyKwh(consumptionProfile, estimatedMonthlyKwh) ||
      Math.abs(consumptionProfile.annual_kwh - annualConsumptionKwh) > 0.001
    ) {
      return fail("price_snapshot", {
        step: 0,
        requiresQuoteRefresh: true,
        fieldErrors: { pricing: "Förbrukningen eller prisberäkningen saknas eller är ogiltig." },
      });
    }

    const resolutionToken = normalizeText(formData.get("energy_area_resolution_token"));
    if (!resolutionToken) {
      return fail("area_mismatch", {
        step: 0,
        requiresQuoteRefresh: true,
        fieldErrors: { pricing: "Adressen behöver verifieras på nytt." },
      });
    }

    const submissionAttemptId = normalizeText(formData.get("submission_attempt_id"));
    if (!isUuid(submissionAttemptId)) {
      return fail("validation", { step: 1, rotateSubmissionAttempt: true });
    }
    const pricingQuoteToken = normalizeText(formData.get("pricing_snapshot_token"));
    const pricingSnapshotReference = normalizeText(formData.get("pricing_snapshot_reference"));
    const currentResolutionToken =
      savedResolutionToken === resolutionToken && savedPricingToken === pricingQuoteToken
        ? savedCurrentResolutionToken
        : undefined;
    let verifiedQuote: Awaited<ReturnType<typeof validateCanonicalWebsiteQuote>>;
    try {
      verifiedQuote = await validateCanonicalWebsiteQuote({
        pricingToken: pricingQuoteToken,
        pricingSnapshotReference,
        resolutionToken,
        currentResolutionToken,
        contract: offer,
        customerType,
        estimatedMonthlyKwh,
        annualConsumptionKwh,
        requestedStartMode,
        requestedStartDate: requestedStartMode === "specific_date" ? requestedStartDate : null,
        location: { postalCode, city, address },
      });
    } catch (error) {
      const publicCode = opsErrorCode(error, "quote validation");
      const priceConflict = publicCode === "price_changed";
      return fail(publicCode, {
        step: 1,
        requiresQuoteRefresh: priceConflict,
        fieldErrors: {
          pricing: priceConflict
            ? "Prisunderlaget kunde inte verifieras. Gå tillbaka till prissteget och försök igen."
            : "Prisunderlaget kunde inte verifieras just nu. Försök igen eller kontakta kundservice.",
        },
      });
    }
    if (!verifiedQuote.ok) {
      console.warn("[website signup] canonical quote verification failed", {
        reason: verifiedQuote.reason,
        offer_reference: offer.offer_reference,
      });
      if (verifiedQuote.reason === 'price_option_terms_unverified') {
        return fail("price_changed", {
          step: 0,
          requiresQuoteRefresh: true,
          fieldErrors: { pricing: PRICE_OPTION_TERMS_UNAVAILABLE },
        });
      }
      if (verifiedQuote.reason === 'quote_notice_missing') {
        return fail("price_changed", {
          step: 0,
          requiresQuoteRefresh: true,
          fieldErrors: { pricing: QUOTE_NOTICE_MISSING },
        });
      }
      return fail("price_changed", {
        step: 1,
        fieldErrors: { pricing: "Prisunderlaget kunde inte verifieras automatiskt. Försök skicka teckningen igen." },
      });
    }
    if (!matchesGridexWebsiteCheckoutPolicy(verifiedQuote.value.quote)) {
      return fail("price_changed", {
        step: 1,
        fieldErrors: { pricing: "Valda avtalsinställningar kunde inte verifieras automatiskt." },
      });
    }
    if (
      verifiedQuote.value.quote.legal_bundle_version &&
      verifiedQuote.value.quote.legal_bundle_version !== legalBundleVersionId
    ) {
      return fail("legal_changed", {
        step: 0,
        legalRefresh: { contract: toSignupContractOption(offer) },
      });
    }
    if (verifiedQuote.value.quote.energy_direction !== offer.energy_direction) {
      console.error("[website signup] quote energy direction mismatch", {
        offer_reference: offer.offer_reference,
        expected_energy_direction: offer.energy_direction,
        received_energy_direction: verifiedQuote.value.quote.energy_direction,
      });
      return fail("price_changed", {
        step: 1,
        fieldErrors: { pricing: "Prisunderlaget stämmer inte med valt avtal." },
      });
    }
    const serverPriceAreaCode = verifiedQuote.value.area.priceAreaCode;
    const serverResolution = verifiedQuote.value.area;
    const signedPreview = quoteToWebsitePricingPreview(
      verifiedQuote.value.quote,
      verifiedQuote.value.pricingToken,
    );
    const displayedPreview = quoteToWebsitePricingPreview(verifiedQuote.value.displayedQuote, pricingQuoteToken);
    const pricingValidation = validatePricingPreviewSnapshot({
      contract: offer,
      snapshot: pricingPreviewSnapshot,
      livePreview: displayedPreview,
      expectedPriceArea: serverPriceAreaCode,
      expectedMonthlyKwh: estimatedMonthlyKwh,
    });
    if (!pricingValidation.ok) {
      console.warn("[website signup] signed pricing preview snapshot mismatch", {
        reasons: pricingValidation.reasons,
        offer_reference: offer.offer_reference,
      });
      return fail("price_changed", {
        step: 1,
        fieldErrors: { pricing: "Prisunderlaget stämmer inte med de valda uppgifterna." },
      });
    }
    const canonicalPricingPreviewSnapshot: Record<string, unknown> = {
      ...(signedPreview as unknown as Record<string, unknown>),
      consumption_profile: consumptionProfile,
    };

    const idempotencyKey = `website-application:${submissionAttemptId}`;
    const externalApplicationId = createExternalApplicationId(submissionAttemptId);
    const linkedAuthUserId = currentAuth?.id ?? null;
    const externalCustomerId =
      currentAuth?.externalCustomerId ??
      createExternalCustomerId([
        "gridex_website_customer_v2",
        customerType,
        customerType === "business" ? organizationNumber : personalNumber,
      ]);

    let order;
    try {
      order = await readCheckout(customerType, offer.energy_direction, offer.offer_reference, formData);
    } catch {
      return fail("order_terms_unavailable", { step: 1 });
    }
    if (!order) return fail("order_confirmation_invalid", { step: 1, rotateSubmissionAttempt: true });
    const extraConsents = { ...dynamicConsent.consents, ...order.order };
    const signedPayloadHash = submissionPayloadHash({
      ...order.metering,
      submissionAttemptId,
      externalApplicationId,
      externalCustomerId,
      offerReference: offer.offer_reference,
      customerType,
      firstName,
      lastName,
      companyName,
      personalNumber,
      organizationNumber,
      companySignerRole,
      companySignerAuthorized,
      differentEmailConfirmed,
      email,
      phone,
      address,
      postalCode,
      city,
      facilityId,
      currentSupplierName,
      currentSupplierUnknown,
      currentSupplierOrgNumber,
      currentSupplierEdielId,
      invoiceEmail,
      billingStreet,
      billingPostalCode,
      billingCity,
      billingCountry,
      meteringPointId,
      readingFrequency,
      measurementType,
      installationDate,
      requestedStartMode,
      requestedStartDate,
      serverPriceAreaCode,
      gridAreaCode: serverResolution.gridAreaCode,
      gridOwnerName: serverResolution.gridOwnerName,
      energyResolutionStatus: serverResolution.resolutionStatus,
      energyResolutionConfidence: serverResolution.confidence,
      pricingSnapshotReference: verifiedQuote.value.quote.pricing_snapshot_reference,
      annualConsumptionKwh,
      quoteToken: verifiedQuote.value.pricingToken,
      canonicalPricingPreviewSnapshot,
      consumptionProfile,
      contractDisplaySnapshot,
      linkedAuthUserId,
      consents: { ...legalConsents, ...extraConsents },
      legalEvidenceSnapshot,
    });

    let acceptedAt: string;
    let immutableContext: Awaited<ReturnType<typeof prepareWebsiteSubmission>>["requestContext"];
    try {
      const prepared = await prepareWebsiteSubmission({
        submissionAttemptId,
        userId: linkedAuthUserId,
        idempotencyKey,
        externalApplicationId,
        externalCustomerId,
        offerReference: offer.offer_reference,
        payloadHash: signedPayloadHash,
        pricingQuoteSnapshot: canonicalPricingPreviewSnapshot,
        contractDisplaySnapshot,
        legalEvidenceSnapshot,
        requestContext: {
          ipAddress: ip,
          ipHash: hashIp(ip),
          userAgent,
          utmSource: normalizeText(formData.get("utm_source")) || null,
          utmMedium: normalizeText(formData.get("utm_medium")) || null,
          utmCampaign: normalizeText(formData.get("utm_campaign")) || null,
        },
      });
      acceptedAt = prepared.acceptedAt;
      immutableContext = prepared.requestContext;
    } catch (error) {
      console.error("[website signup] immutable submission preparation failed", error);
      const mismatch =
        error instanceof Error && /payload changed|idempotency/i.test(error.message);
      const publicCode = mismatch ? "idempotency_mismatch" : opsErrorCode(error);
      return fail(publicCode, {
        step: 1,
        rotateSubmissionAttempt: mismatch,
      });
    }

    let powerOfAttorney: OpsWebsitePowerOfAttorneyInput | null = null;

    if (acceptPowerOfAttorney) {
      const signerName = signerNameForApplication({ firstName, lastName });

      if (!signerName) {
        return fail("validation", {
          step: 0,
          fieldErrors: {
            form: "Ange för- och efternamn för personen som godkänner fullmakten.",
          },
        });
      }

      if (!powerOfAttorneyTextVersionId) {
        console.error(
          "[website signup] required power of attorney is missing a legal text version",
          { offer_reference: offer.offer_reference },
        );
        return fail("legal_config", { step: 1 });
      }

      powerOfAttorney = {
        accepted: true,
        scope: ["supplier_switch", "facility_information_lookup"],
        signerName,
        signerIdentityNumber: personalNumber,
        ...(customerType === "business" && companySignerAuthorized
          ? { signerRole: companySignerRole, signerAuthorityConfirmed: true as const } : {}),
        method: "website_acceptance",
        acceptedAt,
        textVersionId: powerOfAttorneyTextVersionId,
        ipAddress: immutableContext.ipAddress,
        userAgent: immutableContext.userAgent,
      };
    }

    const applicationCustomer: OpsCustomerApplicationInput["customer"] =
      customerType === "business"
        ? {
            customer_type: "business",
            first_name: firstName,
            last_name: lastName,
            company_name: companyName,
            organization_number: organizationNumber,
            personal_number: personalNumber,
            email,
            phone,
            invoice_email: invoiceEmail,
            billing_street: billingStreet,
            billing_postal_code: billingPostalCode,
            billing_city: billingCity,
            billing_country: billingCountry,
          }
        : {
            customer_type: "private",
            first_name: firstName,
            last_name: lastName,
            personal_number: personalNumber,
            email,
            phone,
            invoice_email: invoiceEmail,
            billing_street: billingStreet,
            billing_postal_code: billingPostalCode,
            billing_city: billingCity,
            billing_country: billingCountry,
          };

    const applicationInput = {
      ...order.metering,
      ...(Object.keys(extraConsents).length ? { consents: extraConsents } : {}),
      external_customer_id: externalCustomerId,
      offer_reference: offer.offer_reference,
      quote_reference: verifiedQuote.value.quote.ops_quote_reference,
      settlement: verifiedQuote.value.quote.settlement,
      price_option_reference: verifiedQuote.value.quote.price_option_reference,
      invoice_delivery_method: verifiedQuote.value.quote.invoice_delivery_method,
      selected_component_references: verifiedQuote.value.quote.selected_component_references,
      site_count: verifiedQuote.value.quote.site_count,
      resolution_id: verifiedQuote.value.area.resolutionId,
      annual_consumption_kwh: annualConsumptionKwh,
      start_date: verifiedQuote.value.quote.start_date,
      customer: applicationCustomer,
      site: {
        facility_id: facilityId || null,
        street: address,
        postal_code: postalCode,
        city,
        move_in_date: verifiedQuote.value.quote.start_date,
        current_supplier_name: currentSupplierName || null,
        current_supplier_org_number: currentSupplierOrgNumber || null,
        current_supplier_ediel_id: currentSupplierEdielId || null,
        current_supplier_unknown: currentSupplierUnknown,
        country: "SE",
        price_area_code: verifiedQuote.value.area.priceAreaCode,
        grid_area_code: verifiedQuote.value.area.gridAreaCode,
        grid_owner_name: verifiedQuote.value.area.gridOwnerName,
      },
      metering_point:
        meteringPointId ||
        readingFrequency ||
        measurementType ||
        installationDate
          ? {
              metering_point_id: meteringPointId || null,
              site_facility_id: facilityId || null,
              reading_frequency: readingFrequency || null,
              measurement_type: measurementType || null,
              price_area_code: verifiedQuote.value.area.priceAreaCode,
              grid_area_code: verifiedQuote.value.area.gridAreaCode,
              start_date: verifiedQuote.value.quote.start_date,
              installation_date: installationDate || null,
            }
          : null,
      contract: {
        requested_start_mode: requestedStartMode,
        requested_start_date:
          requestedStartMode === "specific_date"
            ? verifiedQuote.value.quote.start_date
            : null,
      },
      ...(linkedAuthUserId
        ? {
            customer_portal_user_id: linkedAuthUserId,
            auth_user_id: linkedAuthUserId,
          }
        : {}),
      idempotency_key: idempotencyKey,
      // API write contract uses the opaque tenant-scoped reference. The exact
      // internal bundle id is retained separately in legalEvidenceSnapshot.
      legal_bundle_version: legalBundleReference,
      legal_acceptances: legalRequirements.flatMap((requirement) => {
        if (
          legalConsents[requirement.requirement_code] !== true ||
          !requirement.document_reference ||
          !requirement.document_version ||
          !requirement.document_hash
        ) {
          return [];
        }
        return [{
          requirement_code: requirement.requirement_code,
          document_reference: requirement.document_reference,
          document_version: requirement.document_version,
          document_hash: requirement.document_hash,
          accepted: true as const,
          accepted_at: acceptedAt,
        }];
      }),
      powerOfAttorney,
    } satisfies OpsCustomerApplicationInput;

    let submissionLock: Awaited<ReturnType<typeof lockWebsiteSubmissionOpsPayload>>;
    try {
      submissionLock = await lockWebsiteSubmissionOpsPayload({
        submissionAttemptId,
        opsPayloadHash: submissionPayloadHash(
          buildOpsCustomerApplicationPayload(applicationInput),
        ),
      });
    } catch (error) {
      console.error("[website signup] exact OPS payload lock failed", error);
      const mismatch =
        error instanceof Error && /payload changed|idempotency/i.test(error.message);
      const publicCode = mismatch ? "idempotency_mismatch" : opsErrorCode(error);
      return fail(publicCode, {
        step: 1,
        rotateSubmissionAttempt: mismatch,
      });
    }

    const submitApplicationToOps = () => submitOpsCustomerApplication(applicationInput);

    let result: Awaited<ReturnType<typeof submitOpsCustomerApplication>>;
    try {
      result = await submitApplicationToOps();
      if (result.energy_direction && result.energy_direction !== offer.energy_direction) {
        throw new Error("OPS returned an application with a different energy direction than the selected offer.");
      }
    } catch (error) {
      const context = opsErrorContext(error);
      // A retry can fail before OPS reaches the original submission. Only an
      // explicit rejection of that same attempt can settle an unknown outcome.
      const terminalRejection = isOpsError(error) && error.status === 409 && context.code === 'idempotent_failed';
      if (submissionLock === 'accepted' || (submissionLock === 'pending' && !terminalRejection)) {
        return fail("submission_outcome_unknown", { keepPendingAttempt: true });
      }
      const outcomeUnknown = !isOpsError(error) || error.status >= 500 || error.status === 408 ||
        context.code === 'idempotency_in_progress' || context.code === 'application_business_in_progress';
      await updateWebsiteSubmission({
        submissionAttemptId,
        status: outcomeUnknown ? "submitting" : "failed",
        errorCode: outcomeUnknown ? 'submission_outcome_unknown' : context.code || null,
        errorMessage: outcomeUnknown ? null : error instanceof Error ? error.message : String(error),
      }).catch((storageError) => {
        console.error("[website signup] failed to persist submission error", storageError);
      });
      if (outcomeUnknown) return fail("submission_outcome_unknown", { keepPendingAttempt: true });
      const publicCode = opsErrorCode(error);
      const fieldFailure = opsFieldFailure(error);
      return fail(publicCode, {
        ...fieldFailure,
        step:
          publicCode === "offer"
            ? 0
            : fieldFailure.step,
        confirmedTerminalFailure: terminalRejection,
        rotateSubmissionAttempt:
          publicCode === "order_confirmation_invalid" ||
          publicCode === "dynamic_price_consent_required" ||
          publicCode === "idempotency_mismatch" ||
          publicCode === "idempotency_retry_failed",
        requiresQuoteRefresh: publicCode === "offer",
      });
    }

    const portalSeed = {
      submissionAttemptId,
      email,
      firstName: firstName || null,
      lastName: lastName || null,
      companyName: companyName || null,
      phone,
      customerType,
      address,
      postalCode,
      city,
      facilityId: facilityId || null,
      meteringPointId: null,
      offerReference: offer.offer_reference,
      productCode: offer.product_code ?? null,
      contractName: offer.name,
      authenticatedUserId: linkedAuthUserId,
    };
    if (!result.checkout.thank_you_ready) {
      const pendingUpdate = {
        submissionAttemptId, status: 'submitting' as const, portalSeed: pendingPortalSeed(portalSeed),
        opsCustomerNumber: result.customer_number ?? undefined,
        opsApplicationNumber: result.application_number ?? null,
        opsApplicationReference: result.application_reference ?? null,
        opsResultSnapshot: result.raw ?? null,
      }
      await updateWebsiteSubmission(pendingUpdate).catch((error) =>
        queueWebsiteSubmissionReconciliation(pendingUpdate, String(error)).catch((queueError) => {
          console.error('[website signup] received application projection remains pending', queueError)
        }),
      )
      let resultToken: string
      try {
        resultToken = await createWebsiteApplicationResult({
        submissionAttemptId, userId: linkedAuthUserId, receivedAt: acceptedAt,
        result: {
          checkout: result.checkout,
          workflowId: result.workflow_id ?? null, workflowState: result.workflow_state ?? null,
          signatureSnapshotSha256: result.signature_snapshot_sha256 ?? '', status: result.status,
          energyDirection: result.energy_direction ?? offer.energy_direction,
          portalStatus: 'pending', portalMessage: null,
          customerNumber: result.customer_number ?? null, contractNumber: result.contract_number ?? null,
          applicationNumber: result.application_number ?? null, nextStep: result.next_step ?? null,
          nextActionMessage: null, caseReference: null, powerOfAttorneySigned: result.power_of_attorney?.status === 'signed',
          missingFields: result.missing_fields, contractStatus: result.contract_status ?? null,
          signedAt: result.signed_at ?? null, withdrawalDeadlineAt: result.withdrawal_deadline_at ?? null,
          canSendAgreementConfirmation: result.can_send_agreement_confirmation ?? null,
          canStartSwitch: false, canCreateSupplierSwitchRequest: false, canDispatchSupplierSwitch: false, supplierSwitchStatus: result.supplier_switch.status,
          blockingReasons: result.blocking_reasons, warnings: result.warnings,
          communicationQueued: result.communication?.queued ?? [], communicationSent: result.communication?.sent ?? [], communicationFailed: result.communication?.failed ?? [],
        },
        })
      } catch (error) {
        console.error('[website signup] received application receipt requires reconciliation', error)
        await recordWebsiteSubmissionFailure({
          flow: 'received_result_token_reconciliation', submissionAttemptId, email,
          reason: error instanceof Error ? error.message : String(error),
          metadata: { application_number: result.application_number },
        }).catch(() => null)
        return redirect('/teckna-avtal/tack')
      }
      return redirect(`/teckna-avtal/tack?result=${encodeURIComponent(resultToken)}`)
    }
    assertAcceptedApplication(result)
    const acceptedSubmissionUpdate = {
      submissionAttemptId,
      status: "accepted",
      opsCustomerId: result.customer_id ?? null,
      opsCustomerReference: result.customer_reference ?? null,
      opsApplicationNumber: result.application_number,
      opsApplicationReference: result.application_reference ?? null,
      opsContractId: result.contract_id ?? null,
      opsContractReference: result.contract_reference ?? null,
      opsFacilityReference: result.facility_reference ?? null,
      opsMeteringPointReference: result.metering_point_reference ?? null,
      opsCustomerNumber: result.customer_number,
      opsSiteId: result.site_id ?? null,
      opsMeteringPointId: result.metering_point_id ?? null,
      opsWorkflowId: result.workflow_id ?? null,
      opsContinuationJobId: result.continuation_job_id ?? null,
      opsWorkflowState: result.workflow_state,
      opsStatus: result.status,
      opsSupplierSwitchStatus: result.supplier_switch.status,
      opsRequestId: result.request_id ?? null,
      opsCorrelationId: result.correlation_id ?? null,
      opsTraceId: result.trace_id ?? null,
      opsContractSchemaVersion: result.contract_schema_version ?? null,
      apiContractVersionUsed: GRIDEX_WEBSITE_API_CONTRACT_VERSION,
      lastStatusSyncedAt: new Date().toISOString(),
      opsResultSnapshot: result.raw ?? null,
      contractStatus: result.contract_status,
      signedAt: result.signed_at,
      withdrawalDeadlineAt: result.withdrawal_deadline_at ?? null,
      signatureSnapshotSha256: result.signature_snapshot_sha256,
      canSendAgreementConfirmation: result.can_send_agreement_confirmation ?? null,
      canStartSwitch: result.supplier_switch.can_create_request,
      communication: result.communication?.raw ?? null,
    } satisfies WebsiteSubmissionUpdateInput;

    const portalOnboarding = await ensureCustomerPortalOnboarding({
      application: result,
      ...portalSeed,
    }, { queueOnly: true }).catch((error) => {
      console.error(
        "[website signup] non-blocking portal onboarding failed after successful OPS application",
        error,
      );
      return { status: "failed" as const, message: "portal_onboarding_failed" };
    });

    try {
      await updateWebsiteSubmission(acceptedSubmissionUpdate);
    } catch (error) {
      console.error("[website signup] accepted OPS application requires local reconciliation", error);
      const reason = error instanceof Error ? error.message : String(error);
      await queueWebsiteSubmissionReconciliation(acceptedSubmissionUpdate, reason).catch((queueError) => {
        console.error("[website signup] durable reconciliation queue failed", queueError);
      });
      await recordWebsiteSubmissionFailure({
        flow: "accepted_submission_reconciliation",
        submissionAttemptId,
        email,
        reason,
        metadata: {
          application_number: result.application_number,
          customer_number: result.customer_number,
          continuation_job_id: result.continuation_job_id,
          ops_request_id: result.request_id ?? null,
        },
      }).catch((auditError) => {
        console.error("[website signup] reconciliation audit insert failed", auditError);
      });
    }

    let resultToken: string
    try {
      resultToken = await createWebsiteApplicationResult({
        submissionAttemptId,
        userId: linkedAuthUserId,
        result: {
          checkout: result.checkout,
          workflowId: result.workflow_id ?? null,
          workflowState: result.workflow_state ?? null,
          continuationJobId: result.continuation_job_id ?? null,
          signatureSnapshotSha256: result.signature_snapshot_sha256,
          priceEvidence: websitePriceEvidence(canonicalPricingPreviewSnapshot),
          status: result.status,
          energyDirection: result.energy_direction ?? offer.energy_direction,
          portalStatus: safePortalStatus(portalOnboarding.status),
          portalMessage: portalOnboarding.message?.slice(0, 500) ?? null,
          customerNumber: result.customer_number,
          contractNumber: result.contract_number ?? null,
          applicationNumber: result.application_number,
          nextStep: result.next_step ?? null,
          nextActionMessage: publicApplicationMessage(result.nextAction),
          caseReference: result.supplier_switch.request_reference ?? null,
          powerOfAttorneySigned: result.power_of_attorney?.status === 'signed',
          missingFields: result.missing_fields,
          contractStatus: result.contract_status,
          signedAt: result.signed_at,
          withdrawalDeadlineAt: result.withdrawal_deadline_at ?? null,
          canSendAgreementConfirmation: result.can_send_agreement_confirmation ?? null,
          canStartSwitch: result.supplier_switch.can_create_request,
          canCreateSupplierSwitchRequest: result.supplier_switch.can_create_request,
          canDispatchSupplierSwitch: result.supplier_switch.can_dispatch,
          supplierSwitchStatus: result.supplier_switch.status,
          blockingReasons: result.blocking_reasons,
          warnings: result.warnings,
          communicationQueued: result.communication?.queued ?? [],
          communicationSent: result.communication?.sent ?? [],
          communicationFailed: result.communication?.failed ?? [],
        },
      });
    } catch (error) {
      console.error("[website signup] verified result token creation failed after accepted OPS application", error);
      await recordWebsiteSubmissionFailure({
        flow: "accepted_result_token_reconciliation",
        submissionAttemptId,
        email,
        reason: error instanceof Error ? error.message : String(error),
        metadata: {
          application_number: result.application_number,
          customer_number: result.customer_number,
        },
      }).catch(() => null);
      return redirect('/teckna-avtal/tack');
    }

    return redirect(`/teckna-avtal/tack?result=${encodeURIComponent(resultToken)}`);
  }

  async function recoverApplicationReceipt(
    _previous: CheckoutRecoveryState,
    data: FormData,
  ): Promise<CheckoutRecoveryState> {
    "use server";

    const pending = { message: "Vi kunde inte hitta ett kvitto för försöket ännu. Kontrollera igen eller kontakta kundservice." };
    const currentAuth = await getCurrentPortalAuth();
    if (!currentAuth) return { message: "Logga in med kontot som användes vid teckningen för att kontrollera kvittot." };
    const rate = await checkRateLimit(`checkout-receipt:${currentAuth.id}`, { limit: 8, windowMs: 15 * 60 * 1000 });
    if (!rate.allowed) return { message: "Vi kunde inte kontrollera kvittot just nu. Försök igen om en stund." };
    const attemptId = normalizeText(data.get("submission_attempt_id"));
    const recovered = await recoverWebsiteApplicationReceipt({
      submissionAttemptId: attemptId,
      userId: currentAuth.id,
    }).catch(() => null);
    if (!recovered) return pending;
    if (recovered.kind === "received") {
      return { message: `Vi har tagit emot din ansökan med nummer ${recovered.applicationNumber}.` };
    }
    return redirect(`/teckna-avtal/tack?result=${encodeURIComponent(recovered.token)}`);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-14 px-6 py-12 md:py-16">
      <FaqJsonLd items={checkoutFaqItems} />
      <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0B0F17] p-8 md:p-12">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-cyan-500/10 blur-[120px]" />

        <div className="relative grid gap-8 md:grid-cols-[1.1fr_0.9fr] md:items-center">
          <div className="space-y-5">
            <div className="inline-flex rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-300">
              Välj avtal • Granska uppgifter • Teckna elavtal
            </div>

            <div>
              <h1 className="text-4xl font-bold tracking-tight text-white md:text-5xl">
                Teckna elavtal
                <br />
                steg för steg
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-gray-300 md:text-lg">
                Välj elavtal, fyll i dina uppgifter och granska allt innan du
                tecknar. Avtalsstart sker först när Gridex har kontrollerat
                uppgifterna och bekräftat nästa steg.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                href="/elavtal"
                className="rounded-xl border border-white/10 px-5 py-3 text-center text-sm font-semibold text-white transition hover:border-cyan-500/40 hover:bg-white/5"
              >
                Jämför elavtal
              </Link>
              <Link
                href="/kundservice"
                className="rounded-xl border border-white/10 px-5 py-3 text-center text-sm font-semibold text-white transition hover:border-cyan-500/40 hover:bg-white/5"
              >
                Få hjälp
              </Link>
            </div>
          </div>

          <div className="grid gap-4">
            <StepCard
              title="1. Välj avtal"
              text="Se månadsavgift, påslag och fakturaavgift innan du går vidare."
            />
            <StepCard
              title="2. Fyll i uppgifter"
              text="Privat- och företagsfält visas separat. Anläggningsuppgifter kan kompletteras senare."
            />
            <StepCard
              title="3. Granska och teckna"
              text="Kontrollera sammanfattningen och godkänn juridiska dokument var för sig."
            />
          </div>
        </div>
      </section>

      {pageError ? (
        <div
          className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100"
          role="alert"
        >
          {pageError}
        </div>
      ) : null}

      {!status.liveSignupEnabled && !loadError ? (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
          Teckning online är inte aktiverad just nu. Kontakta kundservice om du
          vill ha hjälp.
        </div>
      ) : null}

      <CheckoutAttemptRecovery action={recoverApplicationReceipt} />

      <SignupFlowClient
        contracts={signupOptions}
        contractsLoadError={loadError}
        initialSelectedValue={selectedValue}
        initialCustomerType={initialCustomerType}
        initialMoveInDate={moveInDate}
        authenticatedEmail={currentAuth?.email ?? null}
        authenticationRequired={currentAuth === null}
        authenticationReturnPath={signupReturnPath}
        canSubmit={canSubmit}
        legalDocumentOrigin={legalDocumentOrigin()}
        utm={{
          utm_source: params.utm_source,
          utm_medium: params.utm_medium,
          utm_campaign: params.utm_campaign,
        }}
        action={submitApplicationAction}
        initialPricingPreview={checkoutContextUsable?.pricingPreview ?? null}
        initialQuoteContext={checkoutContextUsable?.quoteContext.current_resolution_token
          ? { ...checkoutContextUsable.quoteContext, current_resolution_token: undefined }
          : checkoutContextUsable?.quoteContext ?? null}
      />

      <FaqList
        items={checkoutFaqItems.slice(0, 8)}
        title="Vanliga frågor om att teckna"
        showAllLink
      />
    </div>
  );
}

function StepCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
      <div className="text-sm font-semibold text-white">{title}</div>
      <p className="mt-1 text-sm text-gray-400">{text}</p>
    </div>
  );
}
