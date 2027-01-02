"use client";

import { MAX_CHECKOUT_STREET_LENGTH } from "@/lib/website/checkoutAddress";
import { parseRequestedStartSelection, PAST_REQUESTED_START_MESSAGE } from "@/lib/website/requestedStart";
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import PriceResultCard from "@/components/PriceResultCard";
import { PRICE_OPTION_TERMS_UNAVAILABLE } from '@/lib/website/priceOptionTerms';
import {
  buildCustomerEnteredConsumptionProfile,
  buildEstimatedConsumptionProfile,
  consumptionProfileMatchesMonthlyKwh,
  estimateAnnualConsumptionKwh,
  normalizeWebsiteConsumptionProfile,
  validAnnualConsumptionKwh,
  type WebsiteConsumptionExtra,
  type WebsiteConsumptionProfile,
  type WebsiteHeatingType,
  type WebsiteHousingType,
} from "@/lib/website/consumptionEstimator";
import {
  normalizeWebsitePostalCode,
  previewWebsitePricing,
  WebsiteApiError,
  type WebsiteEnergyResolveInput,
  type WebsiteEnergyResolution,
  type WebsitePriceArea,
  type WebsitePricingPreview,
  type WebsitePricingQuoteContext,
} from "@/lib/website/publicApi";
import { assertQuoteMatchesArea, createEnergyAreaLookup, energyAreaLookupKey } from '@/lib/website/energyAreaLookup';
import {
  contractSupportsCustomerType,
  type WebsiteCustomerType,
} from "@/lib/website/customerType";
import {
  isStrictCalendarDate,
  stockholmCalendarDate,
} from "@/lib/website/businessDate";
import type { RequestedStartMode } from "@/lib/website/requestedStart";

export type ContractOption = {
  name: string;
  value: string;
  offerReference: string;
  energyDirection?: 'consumption' | 'production';
  customerTypes?: string[] | null;
  priceTermsBlocked?: boolean;
};

type Props = {
  contracts?: ContractOption[];
  contractsLoadError?: string | null;
  initialSelectedValue?: string;
  selectedValue?: string;
  onSelectedValueChange?: (value: string) => void;
  onPricingPreviewChange?: (preview: WebsitePricingPreview | null) => void;
  onEnergyResolutionChange?: (
    resolution: WebsiteEnergyResolution | null,
  ) => void;
  onEstimatedMonthlyKwhChange?: (kwh: number | null) => void;
  onConsumptionProfileChange?: (profile: WebsiteConsumptionProfile | null) => void;
  onQuoteContextChange?: (context: WebsitePricingQuoteContext | null) => void;
  initialPricingPreview?: WebsitePricingPreview | null;
  initialQuoteContext?: WebsitePricingQuoteContext | null;
  initialMoveInDate?: string | null;
  customerType?: WebsiteCustomerType;
  onCustomerTypeChange?: (value: WebsiteCustomerType) => void;
  showCustomerTypeSelector?: boolean;
  persistCheckoutContext?: boolean;
  onContinue?: () => void;
  resetSignal?: number;
};

type ConsumptionMode = "known" | "estimate" | null;

const HOUSING_OPTIONS: Array<{ value: WebsiteHousingType; label: string }> = [
  { value: "apartment", label: "Lägenhet" },
  { value: "row_house", label: "Radhus" },
  { value: "semi_detached", label: "Parhus" },
  { value: "villa", label: "Villa" },
  { value: "holiday_home", label: "Fritidshus" },
  { value: "other", label: "Annat boende" },
];

const HEATING_OPTIONS: Array<{ value: WebsiteHeatingType; label: string }> = [
  { value: "direct_electric", label: "Direktverkande el" },
  { value: "air_heat_pump", label: "Luftvärmepump" },
  { value: "ground_source_heat_pump", label: "Berg- eller jordvärme" },
  { value: "district_heating", label: "Fjärrvärme" },
  { value: "wood_or_pellets", label: "Ved eller pellets" },
  { value: "other", label: "Annan uppvärmning" },
  { value: "unknown", label: "Vet inte" },
];

const EXTRA_OPTIONS: Array<{ value: WebsiteConsumptionExtra; label: string }> = [
  { value: "electric_vehicle", label: "Elbil" },
  { value: "pool", label: "Pool" },
  { value: "spa", label: "Spabad" },
  { value: "sauna", label: "Bastu" },
  { value: "air_conditioning", label: "Luftkonditionering" },
  { value: "heated_garage", label: "Uppvärmt garage" },
  { value: "solar_panels", label: "Solceller" },
  { value: "home_battery", label: "Hemmabatteri" },
];

function normalizeContractType(
  type: string,
): WebsitePricingPreview["contract"]["contractType"] {
  if (type === "fixed") return "fixed";
  if (type === "monthly_fixed" || type === "fixed_monthly")
    return "monthly_fixed";
  if (type === "spot_monthly" || type === "variable_spot") return "spot_monthly";
  if (/quarter|15[_ -]?min|kvart/.test(type)) return "spot_quarterly";
  if (/hour|tim/.test(type)) return "spot_hourly";
  if (type === "portfolio" || type === "portfolio_managed")
    return "portfolio_managed";
  if (type === "mix" || type === "mixed") return "mix";
  return "spot_monthly";
}

function customerSafeError(error: unknown, stage: 'area' | 'price' = 'price') {
  const message =
    error instanceof Error ? error.message : "Kunde inte hämta pris just nu.";
  if (
    /NEXT_REDIRECT|NEXT_HTTP_ERROR_FALLBACK|redirect/i.test(message) ||
    /<!doctype|<html|text\/html/i.test(message)
  ) {
    return stage === 'area' ? 'Elområdet kunde inte kontrolleras just nu. Försök igen.' : "Priset kunde inte hämtas just nu. Kontrollera uppgifterna och försök igen.";
  }
  if (stage === 'price' && /Tjänsten kunde inte slutföra åtgärden just nu/i.test(message)) {
    return "Elområdet hittades, men priset kunde inte hämtas för det valda avtalet. Försök igen eller kontakta kundservice om felet kvarstår.";
  }
  return message || "Kunde inte hämta pris just nu.";
}

function areaLabel(area: WebsitePriceArea | null) {
  return area ? `Elområde: ${area}` : "Ange adress för att räkna pris";
}

const areaSources = {
  facility_data: 'Anläggningsuppgifter',
  grid_area_master: 'Nätområdesregistret',
  address_polygon: 'Adressens geografiska läge',
  postal_city_consensus: 'Postnummer och ort',
  postal_consensus: 'Postnummer',
};

function inputNumber(value: string): number | null {
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function restoredProfile(
  initialQuoteContext: WebsitePricingQuoteContext | null,
  initialPricingPreview: WebsitePricingPreview | null,
): WebsiteConsumptionProfile | null {
  const normalized = normalizeWebsiteConsumptionProfile(
    initialQuoteContext?.consumption_profile,
  );
  if (normalized) return normalized;
  if (initialPricingPreview?.kwh && initialPricingPreview.kwh > 0) {
    return buildCustomerEnteredConsumptionProfile(
      Math.round(initialPricingPreview.kwh * 12),
    );
  }
  return null;
}


function withCheckoutStorage<T>(operation: (storage: Storage) => T): T | undefined {
  try {
    return operation(window.sessionStorage);
  } catch {
    // Checkout can continue with the current in-memory values.
    return undefined;
  }
}

export default function ElectricityCalculator({
  contracts = [],
  contractsLoadError = null,
  initialSelectedValue = "",
  selectedValue: controlledSelectedValue,
  onSelectedValueChange,
  onPricingPreviewChange,
  onEnergyResolutionChange,
  onEstimatedMonthlyKwhChange,
  onConsumptionProfileChange,
  onQuoteContextChange,
  initialPricingPreview = null,
  initialQuoteContext = null,
  initialMoveInDate = null,
  customerType: controlledCustomerType,
  onCustomerTypeChange,
  showCustomerTypeSelector = false,
  persistCheckoutContext = false,
  onContinue,
  resetSignal = 0,
}: Props) {
  const router = useRouter();
  const [refreshingCatalog, refreshCatalog] = useTransition();
  const initialValue = contracts.some(
    (contract) => contract.value === initialSelectedValue,
  )
    ? initialSelectedValue
    : (contracts[0]?.value ?? "");
  const initialConsumptionProfile = useMemo(
    () => restoredProfile(initialQuoteContext, initialPricingPreview),
    [initialPricingPreview, initialQuoteContext],
  );
  const initialDirection = initialPricingPreview?.energy_direction ?? contracts.find(contract => contract.value === initialValue)?.energyDirection ?? 'consumption';
  const [postalCode, setPostalCode] = useState(initialQuoteContext?.postal_code ?? "");
  const [city, setCity] = useState(initialQuoteContext?.city ?? "");
  const [address, setAddress] = useState(initialQuoteContext?.address ?? "");
  const [consumptionMode, setConsumptionMode] = useState<ConsumptionMode>(
    initialConsumptionProfile?.source === "estimated"
      ? "estimate"
      : initialConsumptionProfile
        ? "known"
        : null,
  );
  const [annualByDirection, setAnnualByDirection] = useState(() => ({
    consumption: initialDirection === 'consumption' && initialConsumptionProfile?.source === 'customer_entered' ? String(initialConsumptionProfile.annual_kwh) : '',
    production: initialDirection === 'production' && initialConsumptionProfile?.source === 'customer_entered' ? String(initialConsumptionProfile.annual_kwh) : '',
  }));
  const [housingType, setHousingType] = useState<WebsiteHousingType | "">(
    initialConsumptionProfile?.housing_type ?? "",
  );
  const [areaSqmInput, setAreaSqmInput] = useState(
    initialConsumptionProfile?.area_sqm ? String(initialConsumptionProfile.area_sqm) : "",
  );
  const [heatingType, setHeatingType] = useState<WebsiteHeatingType | "">(
    initialConsumptionProfile?.heating_type ?? "",
  );
  const [householdSizeInput, setHouseholdSizeInput] = useState(
    initialConsumptionProfile?.household_size
      ? String(initialConsumptionProfile.household_size)
      : "",
  );
  const [extras, setExtras] = useState<WebsiteConsumptionExtra[]>(
    initialConsumptionProfile?.extras ?? [],
  );
  const [estimatedAnnualOverride, setEstimatedAnnualOverride] = useState<string | null>(
    initialConsumptionProfile?.source === "estimated" &&
      initialConsumptionProfile.customer_adjusted
      ? String(initialConsumptionProfile.annual_kwh)
      : null,
  );
  const [internalSelectedValue, setInternalSelectedValue] = useState(initialValue);
  const [internalCustomerType, setInternalCustomerType] = useState<WebsiteCustomerType>("private");
  const [requestedStartMode, setRequestedStartMode] = useState<RequestedStartMode>(
    initialQuoteContext?.requested_start_mode ?? initialPricingPreview?.requested_start_mode ?? (initialMoveInDate ? "specific_date" : "earliest_possible"),
  );
  const [requestedStartDate, setRequestedStartDate] = useState(
    initialQuoteContext?.requested_start_date ??
      (initialPricingPreview?.requested_start_mode === "specific_date" ? initialPricingPreview.start_date : initialMoveInDate ?? ""),
  );
  const [resolution, setResolutionState] = useState<WebsiteEnergyResolution | null>(
    initialQuoteContext
      ? {
          status: "restored_verified_quote",
          price_area_code: initialQuoteContext.price_area_code,
          grid_area_code: initialQuoteContext.grid_area_code ?? null,
          grid_owner_name: initialQuoteContext.grid_owner_name ?? null,
          confidence: 1,
          source: "server_checkout_context",
        }
      : null,
  );
  const [result, setResultState] = useState<WebsitePricingPreview | null>(
    initialPricingPreview,
  );
  const [comparison, setComparison] = useState<WebsitePricingPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const calculationGeneration = useRef(0);
  const quoteAttempt = useRef<{ input: string; id: string } | null>(null);
  const calculationRequest = useRef<AbortController | null>(null);
  const cancelCalculation = useCallback(() => {
    calculationGeneration.current += 1;
    calculationRequest.current?.abort();
    calculationRequest.current = null;
  }, []);
  const areaGeneration = useRef(0);
  const areaLookup = useMemo(() => createEnergyAreaLookup(), []);
  const [areaState, setAreaState] = useState<{ state: 'idle' | 'checking' | 'ready' | 'error'; message: string | null }>({
    state: initialQuoteContext ? 'ready' : 'idle', message: null,
  });
  const areaInput = useMemo<WebsiteEnergyResolveInput>(() => ({
    postal_code: normalizeWebsitePostalCode(postalCode), city: city.trim(),
    address: address.trim(), street: address.trim(), requested_start_mode: requestedStartMode,
    requested_start_date: requestedStartMode === 'specific_date' ? requestedStartDate : null,
  }), [postalCode, city, address, requestedStartMode, requestedStartDate]);
  const restoredAreaKey = useRef(initialPricingPreview && initialQuoteContext ? energyAreaLookupKey(areaInput) : null);
  useEffect(() => () => { areaGeneration.current += 1; areaLookup.clear(); }, [areaLookup]);
  useEffect(() => cancelCalculation, [cancelCalculation]);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<
    | { status: "pending" }
    | { status: "failed"; body: string; timedOut?: boolean }
    | { status: "recalculate" }
    | { status: "ready"; href: string }
    | null
  >(null);

  const customerType = controlledCustomerType ?? internalCustomerType;
  const availableContracts = useMemo(
    () =>
      contracts.filter((contract) =>
        contractSupportsCustomerType(contract.customerTypes, customerType),
      ),
    [contracts, customerType],
  );
  const selectedValue = controlledSelectedValue ?? internalSelectedValue;
  const selectedContract = useMemo(
    () =>
      availableContracts.find((contract) => contract.value === selectedValue) ?? null,
    [availableContracts, selectedValue],
  );
  const effectiveArea = resolution?.price_area_code ?? null;
  const areaSource = resolution?.price_area_assurance?.source;
  const areaSourceLabel = areaSource && Object.hasOwn(areaSources, areaSource) ? areaSources[areaSource] : null;
  const hasContracts = availableContracts.length > 0;
  const direction = selectedContract?.energyDirection ?? 'consumption';
  const annualKwhInput = annualByDirection[direction];
  const effectiveConsumptionMode: ConsumptionMode =
    customerType === "business" || selectedContract?.energyDirection === 'production' ? "known" : consumptionMode;

  const suggestedAnnualKwh = useMemo(() => {
    if (
      effectiveConsumptionMode !== "estimate" ||
      !housingType ||
      !heatingType
    ) return null;
    const areaSqm = inputNumber(areaSqmInput);
    const householdSize = inputNumber(householdSizeInput);
    if (
      areaSqm === null ||
      areaSqm < 10 ||
      areaSqm > 2_000 ||
      householdSize === null ||
      householdSize < 1 ||
      householdSize > 20
    ) return null;
    return estimateAnnualConsumptionKwh({
      housingType,
      areaSqm,
      heatingType,
      householdSize,
      extras,
    });
  }, [
    areaSqmInput,
    effectiveConsumptionMode,
    extras,
    heatingType,
    householdSizeInput,
    housingType,
  ]);

  const consumptionProfile = useMemo<WebsiteConsumptionProfile | null>(() => {
    try {
      if (effectiveConsumptionMode === "known") {
        const annual = validAnnualConsumptionKwh(annualKwhInput);
        return annual === null ? null : buildCustomerEnteredConsumptionProfile(annual);
      }
      if (
        effectiveConsumptionMode !== "estimate" ||
        suggestedAnnualKwh === null ||
        !housingType ||
        !heatingType
      ) return null;
      const areaSqm = inputNumber(areaSqmInput);
      const householdSize = inputNumber(householdSizeInput);
      const annual =
        estimatedAnnualOverride === null
          ? suggestedAnnualKwh
          : validAnnualConsumptionKwh(estimatedAnnualOverride);
      if (areaSqm === null || householdSize === null || annual === null) return null;
      return buildEstimatedConsumptionProfile({
        housingType,
        areaSqm,
        heatingType,
        householdSize,
        extras,
        annualKwh: annual,
      });
    } catch {
      return null;
    }
  }, [
    annualKwhInput,
    areaSqmInput,
    effectiveConsumptionMode,
    estimatedAnnualOverride,
    extras,
    heatingType,
    householdSizeInput,
    housingType,
    suggestedAnnualKwh,
  ]);
  const monthlyKwh = consumptionProfile?.monthly_kwh ?? null;

  useEffect(() => {
    if (!persistCheckoutContext) return;
    const savedType = withCheckoutStorage(storage => storage.getItem("gridex_checkout_customer_type"));
    const storedProfile = withCheckoutStorage(storage => storage.getItem("gridex_checkout_consumption_profile"));
    const savedDirection = withCheckoutStorage(storage => storage.getItem("gridex_checkout_energy_direction"));
    let savedProfile: WebsiteConsumptionProfile | null = null;
    try {
      savedProfile = normalizeWebsiteConsumptionProfile(JSON.parse(storedProfile ?? "null"));
    } catch {
      withCheckoutStorage(storage => storage.removeItem("gridex_checkout_consumption_profile"));
    }
    if (
      !controlledCustomerType &&
      (savedType === "private" || savedType === "business")
    ) {
      setInternalCustomerType(savedType);
      onCustomerTypeChange?.(savedType);
    }
    if (!initialConsumptionProfile && savedProfile && (savedDirection === 'consumption' || savedDirection === 'production')) {
      if (savedProfile.source === "customer_entered") {
        if (savedDirection === 'consumption') setConsumptionMode("known");
        setAnnualByDirection(previous => ({ ...previous, [savedDirection]: String(savedProfile.annual_kwh) }));
      } else if (savedDirection === 'consumption') {
        setConsumptionMode("estimate");
        setHousingType(savedProfile.housing_type ?? "");
        setAreaSqmInput(savedProfile.area_sqm ? String(savedProfile.area_sqm) : "");
        setHeatingType(savedProfile.heating_type ?? "");
        setHouseholdSizeInput(
          savedProfile.household_size ? String(savedProfile.household_size) : "",
        );
        setExtras(savedProfile.extras ?? []);
        setEstimatedAnnualOverride(
          savedProfile.customer_adjusted ? String(savedProfile.annual_kwh) : null,
        );
      }
    }
  }, [
    controlledCustomerType,
    initialConsumptionProfile,
    onCustomerTypeChange,
    persistCheckoutContext,
  ]);

  useEffect(() => {
    onEstimatedMonthlyKwhChange?.(monthlyKwh);
    onConsumptionProfileChange?.(consumptionProfile);
    if (!persistCheckoutContext) return;
    withCheckoutStorage(storage => {
      if (consumptionProfile) {
        storage.setItem("gridex_checkout_consumption_profile", JSON.stringify(consumptionProfile));
        storage.setItem("gridex_checkout_energy_direction", direction);
        storage.setItem("gridex_checkout_monthly_kwh", String(consumptionProfile.monthly_kwh));
      } else {
        storage.removeItem("gridex_checkout_consumption_profile");
        storage.removeItem("gridex_checkout_energy_direction");
        storage.removeItem("gridex_checkout_monthly_kwh");
      }
    });
  }, [
    consumptionProfile,
    direction,
    monthlyKwh,
    onConsumptionProfileChange,
    onEstimatedMonthlyKwhChange,
    persistCheckoutContext,
  ]);

  const setSelectedValue = useCallback(
    (value: string) => {
      cancelCalculation();
      setLoading(false);
      setInternalSelectedValue(value);
      onSelectedValueChange?.(value);
      setResultState(null);
      onPricingPreviewChange?.(null);
      onQuoteContextChange?.(null);
      setHandoff(null);
    }, [cancelCalculation, onPricingPreviewChange, onQuoteContextChange, onSelectedValueChange],
  );


  useEffect(() => {
    if (selectedContract || availableContracts.length === 0) return;
    setSelectedValue(availableContracts[0].value);
  }, [availableContracts, selectedContract, setSelectedValue]);

  useEffect(() => {
    if (resetSignal <= 0) return;
    cancelCalculation();
    setLoading(false);
    setResultState(null);
    setHandoff(null);
    setError(null);
  }, [cancelCalculation, resetSignal]);

  const setResolution = useCallback((value: WebsiteEnergyResolution | null) => {
    setResolutionState(value);
    onEnergyResolutionChange?.(value);
  }, [onEnergyResolutionChange]);

  function invalidateArea() {
    areaGeneration.current += 1;
    areaLookup.clear();
    restoredAreaKey.current = null;
    setResolution(null);
    setAreaState({ state: 'idle', message: null });
  }

  const lookupArea = useCallback(async () => {
    const generation = areaGeneration.current;
    setAreaState({ state: 'checking', message: null });
    try {
      const value = await areaLookup.get(areaInput);
      if (generation !== areaGeneration.current) throw new Error('calculation_superseded');
      setResolution(value);
      setAreaState({ state: 'ready', message: null });
      return value;
    } catch (reason) {
      if (generation === areaGeneration.current) {
        setAreaState({ state: 'error', message: customerSafeError(reason, 'area') });
      }
      throw reason;
    }
  }, [areaInput, areaLookup, setResolution]);

  useEffect(() => {
    if (contractsLoadError || !/^\d{5}$/.test(areaInput.postal_code ?? '') || !areaInput.city || !areaInput.address ||
        (areaInput.requested_start_mode === 'specific_date' && !isStrictCalendarDate(areaInput.requested_start_date ?? '')) ||
        restoredAreaKey.current === energyAreaLookupKey(areaInput)) return;
    // No polling/retry loop: one lookup after typing settles. Price retrieval
    // shares this request and its still-valid result.
    const timer = window.setTimeout(() => { void lookupArea().catch(() => {}); }, 800);
    return () => window.clearTimeout(timer);
  }, [areaInput, contractsLoadError, lookupArea]);

  function setResult(value: WebsitePricingPreview | null) {
    setResultState(value);
    onPricingPreviewChange?.(value);
  }

  function clearQuote() {
    quoteAttempt.current = null;
    cancelCalculation();
    setLoading(false);
    setResult(null);
    setComparison(null);
    onQuoteContextChange?.(null);
    setHandoff(null);
    setError(null);
  }

  function setCustomerType(value: WebsiteCustomerType) {
    setInternalCustomerType(value);
    onCustomerTypeChange?.(value);
    if (persistCheckoutContext) {
      withCheckoutStorage(storage => storage.setItem("gridex_checkout_customer_type", value));
    }
    clearQuote();
  }

  function changeConsumptionMode(value: Exclude<ConsumptionMode, null>) {
    setConsumptionMode(value);
    clearQuote();
  }

  function updateEstimateInput(setter: (value: string) => void, value: string) {
    setter(value);
    clearQuote();
  }

  function toggleExtra(value: WebsiteConsumptionExtra) {
    setExtras((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    );
    clearQuote();
  }

  async function resolveArea(generation: number): Promise<WebsiteEnergyResolution> {
    const normalizedPostalCode = normalizeWebsitePostalCode(postalCode);
    if (
      !/^\d{5}$/.test(normalizedPostalCode) ||
      !city.trim() ||
      !address.trim()
    ) {
      throw new Error(
        "Ange adress, ort och ett svenskt postnummer med 5 siffror innan du räknar pris.",
      );
    }

    const resolved = await lookupArea();
    if (generation !== calculationGeneration.current) throw new Error('calculation_superseded');
    setResolution(resolved);
    if (!resolved.price_area_code) {
      throw new Error(
        resolved.customer_message ||
          "Vi kunde inte fastställa elområdet automatiskt. Kontrollera adressen eller kontakta kundservice.",
      );
    }
    return resolved;
  }

  function startCalculationRequest() {
    calculationRequest.current?.abort();
    const controller = new AbortController();
    calculationRequest.current = controller;
    return controller.signal;
  }

  async function saveCheckoutContext(body: string, generation: number, signal: AbortSignal) {
    setHandoff({ status: "pending" });
    try {
      const response = await fetch("/api/checkout/context", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body,
        signal,
      });
      const data = (await response.json().catch(() => null)) as { checkout_token?: unknown; code?: unknown } | null;
      if (signal.aborted || generation !== calculationGeneration.current) return;
      if (response.status === 409 && data?.code === "quote_attempt_mismatch") {
        setHandoff({ status: "recalculate" });
        return;
      }
      if (response.status === 503 && data?.code === "checkout_handoff_timeout") {
        setHandoff({ status: "failed", body, timedOut: true });
        return;
      }
      if (!response.ok || typeof data?.checkout_token !== "string" || !data.checkout_token) {
        throw new Error("Checkout link unavailable");
      }
      setHandoff({ status: "ready", href: `/teckna-avtal?checkout=${encodeURIComponent(data.checkout_token)}` });
    } catch {
      if (!signal.aborted && generation === calculationGeneration.current) setHandoff({ status: "failed", body });
    }
  }

  async function calculate() {
    if (contractsLoadError || selectedContract?.priceTermsBlocked) return;
    if (!selectedContract)
      return setError("Välj ett avtal för att räkna pris.");
    const start = parseRequestedStartSelection({ mode: requestedStartMode, requestedDate: requestedStartMode === "specific_date" ? requestedStartDate : null });
    if (!start.ok)
      return setError(start.code === "requested_start_date_past" ? PAST_REQUESTED_START_MESSAGE : "Välj ett giltigt startdatum innan du räknar pris.");
    if (!consumptionProfile || !monthlyKwh)
      return setError(
        customerType === "business"
          ? "Ange företagets uppskattade årsförbrukning innan du räknar pris."
          : "Ange din årsförbrukning eller fyll i bostadsuppgifterna för att få en uppskattning.",
      );
    const normalizedPostalCode = normalizeWebsitePostalCode(postalCode);
    if (
      !/^\d{5}$/.test(normalizedPostalCode) ||
      !city.trim() ||
      !address.trim()
    ) {
      return setError(
        "Ange adress, ort och ett svenskt postnummer med 5 siffror innan du räknar pris.",
      );
    }

    const generation = ++calculationGeneration.current;
    const signal = startCalculationRequest();
    setLoading(true);
    setError(null);
    setHandoff(null);
    setResult(null);
    onQuoteContextChange?.(null);
    try {
      const resolved = await resolveArea(generation);
      const resolvedArea = resolved.price_area_code;
      if (!resolvedArea) throw new Error("Elområdet kunde inte verifieras.");
      const inputKey = JSON.stringify([customerType, selectedContract.offerReference, normalizedPostalCode, city.trim(), address.trim(),
        start.value, resolved.resolution_token, consumptionProfile]);
      const previousAttempt = quoteAttempt.current?.input === inputKey ? quoteAttempt.current : null;
      const quoteAttemptId = previousAttempt?.id ?? crypto.randomUUID();
      quoteAttempt.current = { input: inputKey, id: quoteAttemptId };
      const { checkout_token: checkoutToken, ...preview } = await previewWebsitePricing({
        offer_reference: selectedContract.offerReference,
        price_area_code: resolvedArea,
        resolution_token: resolved.resolution_token ?? null,
        postal_code: normalizedPostalCode,
        city: city.trim(),
        address: address.trim(),
        estimated_monthly_kwh: monthlyKwh,
        annual_consumption_kwh: consumptionProfile.annual_kwh,
        grid_area_code: resolved.grid_area_code ?? null,
        customer_type: customerType,
        requested_start_mode: requestedStartMode,
        requested_start_date: requestedStartMode === "specific_date" ? requestedStartDate : null,
        quote_attempt_id: quoteAttemptId,
        ...(persistCheckoutContext ? { checkout_consumption_profile: consumptionProfile } : {}),
        ...(persistCheckoutContext && previousAttempt ? { resume_checkout_attempt: true } : {}),
      }, signal);
      if (generation !== calculationGeneration.current) return;
      assertQuoteMatchesArea(preview, resolved, selectedContract.offerReference);
      if (!consumptionProfileMatchesMonthlyKwh(consumptionProfile, preview.kwh)) {
        throw new Error("Prisberäkningen returnerade en annan förbrukning än den du godkände.");
      }
      const verifiedPreview = {
        ...preview,
        customer_type: customerType,
        requested_start_mode: requestedStartMode,
        contract: {
          ...preview.contract,
          contractType: normalizeContractType(preview.contract.contractType),
          offer_reference:
            preview.contract.offer_reference ?? selectedContract.offerReference,
        },
      } satisfies WebsitePricingPreview;
      const nextQuoteContext = {
        resolution_token: resolved.resolution_token ?? null,
        resolution_id: resolved.resolution_id ?? null,
        postal_code: normalizedPostalCode,
        city: city.trim(),
        address: address.trim(),
        price_area_code: resolvedArea,
        grid_area_code: resolved.grid_area_code ?? null,
        grid_owner_name: resolved.grid_owner_name ?? null,
        // Once OPS has issued the quote, its signed consumption value is the
        // canonical checkout value. The customer profile remains the source
        // for annual consumption and the tolerance-based consistency check.
        estimated_monthly_kwh: preview.kwh,
        annual_consumption_kwh: consumptionProfile.annual_kwh,
        consumption_profile: consumptionProfile,
        price_option_reference: preview.price_option_reference ?? null,
        invoice_delivery_method: preview.invoice_delivery_method,
        selected_component_references: preview.selected_component_references ?? [],
        site_count: preview.site_count,
        requested_start_mode: requestedStartMode,
        requested_start_date: requestedStartMode === "specific_date" ? preview.start_date : null,
        quote_attempt_id: quoteAttemptId,
      } satisfies WebsitePricingQuoteContext;

      setResult(verifiedPreview);
      onQuoteContextChange?.(nextQuoteContext);
      quoteAttempt.current = null;
      if (persistCheckoutContext && checkoutToken) {
        setHandoff({ status: "ready", href: `/teckna-avtal?checkout=${encodeURIComponent(checkoutToken)}` });
      } else if (persistCheckoutContext && preview.pricing_token) {
        void saveCheckoutContext(JSON.stringify({
          customer_type: customerType,
          offer_reference: selectedContract.offerReference,
          pricing_token: preview.pricing_token,
          pricing_snapshot_reference: preview.pricing_snapshot_reference,
          ...nextQuoteContext,
        }), generation, signal);
      }
    } catch (err) {
      if (generation !== calculationGeneration.current) return;
      onQuoteContextChange?.(null);
      // Only a definitive failed receipt retires the key. Preserve it for an uncertain outcome.
      if (err instanceof WebsiteApiError && err.status === 409 && err.code === 'idempotency_previous_attempt_failed') {
        quoteAttempt.current = null;
      }
      setError(customerSafeError(err));
    } finally {
      if (generation === calculationGeneration.current) setLoading(false);
    }
  }

  const postalCodeHelpId = "calculator-postal-code-help";
  const calculationStatusId = "calculator-status";
  const displayedEstimatedAnnual =
    estimatedAnnualOverride ??
    (suggestedAnnualKwh === null ? "" : String(suggestedAnnualKwh));

  return (
    <section
      id="rakna-elpris"
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0B0F17] p-6 md:p-10"
    >
      <div className="pointer-events-none absolute -top-24 right-0 h-56 w-56 rounded-full bg-cyan-500/10 blur-[100px]" />
      <div className="relative space-y-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <div className="inline-flex rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-300">
              Adress → elområde → förbrukning → pris
            </div>
            <h2 className="mt-4 text-3xl font-bold text-white md:text-4xl">
              Räkna ditt elpris
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-white/60 md:text-base">
              Välj om du känner till din årsförbrukning eller vill ha hjälp att uppskatta den. Samma godkända uppgifter används när du tecknar.
            </p>
          </div>
          <div
            className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-gray-300"
            aria-live="polite"
          >
            {areaLabel(effectiveArea)}
          </div>
        </div>

        {contractsLoadError || !hasContracts ? (
          <div className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100" role="status">
            <p>{contractsLoadError ?? "Det finns inga aktuella elavtal att räkna på just nu."}</p>
            {contractsLoadError && <button type="button" className="underline disabled:opacity-60" disabled={refreshingCatalog}
              onClick={() => refreshCatalog(() => router.refresh())}>
              {refreshingCatalog ? 'Kontrollerar elavtal…' : 'Kontrollera aktuella elavtal igen'}
            </button>}
          </div>
        ) : null}

        {showCustomerTypeSelector ? (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-white/80">
              Vem ska teckna avtalet?
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["private", "business"] as const).map((value) => (
                <label
                  key={value}
                  className={`cursor-pointer rounded-2xl border p-4 text-sm font-semibold transition ${customerType === value ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-100" : "border-white/10 bg-white/5 text-gray-300"}`}
                >
                  <input
                    className="sr-only"
                    type="radio"
                    name="calculator_customer_type"
                    value={value}
                    checked={customerType === value}
                    onChange={() => setCustomerType(value)}
                  />
                  {value === "private" ? "Privatkund" : "Företag"}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="calculator-postal-code" className="text-sm font-medium text-white/80">
              Postnummer
            </label>
            <input
              id="calculator-postal-code"
              placeholder="Till exempel 21120"
              inputMode="numeric"
              value={postalCode}
              onChange={(event) => {
                setPostalCode(event.target.value);
                invalidateArea();
                clearQuote();
              }}
              aria-describedby={postalCodeHelpId}
              className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none transition placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
            />
            <p id={postalCodeHelpId} className="text-xs text-white/75">
              Används tillsammans med adress och ort för att fastställa rätt elområde.
            </p>
          </div>
          <div className="space-y-2">
            <label htmlFor="calculator-city" className="text-sm font-medium text-white/80">
              Ort
            </label>
            <input
              id="calculator-city"
              placeholder="Till exempel Malmö"
              value={city}
              onChange={(event) => {
                setCity(event.target.value);
                invalidateArea();
                clearQuote();
              }}
              className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none transition placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="calculator-address" className="text-sm font-medium text-white/80">
              Adress
            </label>
            <input
              id="calculator-address"
              maxLength={MAX_CHECKOUT_STREET_LENGTH}
              aria-describedby="calculator-address-limit"
              placeholder="Gata och nummer"
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
                invalidateArea();
                clearQuote();
              }}
              className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none transition placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
            />
            <p id="calculator-address-limit" className="text-xs text-gray-400">
              Högst {MAX_CHECKOUT_STREET_LENGTH} tecken.
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-gray-300">
            <div role="status" aria-live="polite" aria-busy={areaState.state === 'checking'}>
              <div className="font-medium text-white">
                {areaState.state === 'checking' ? 'Kontrollerar ditt elområde…' : resolution?.price_area_code
                  ? `${resolution.price_area_assurance?.status === 'estimated' ? 'Uppskattat elområde' : resolution.price_area_assurance?.status === 'verified' ? 'Verifierat elområde' : 'Elområde i prisunderlaget'}: ${resolution.price_area_code}`
                  : 'Se ditt elområde'}
              </div>
              <p className="mt-2 text-xs leading-5 text-gray-400">
                {areaState.message ?? (resolution?.price_area_code ? 'Området gäller adressen ovan och används för din prisjämförelse.' : 'Fyll i adress, postnummer och ort. Då visas ditt elområde automatiskt, innan du hämtar pris.')}
              </p>
              {areaSourceLabel && <p className="mt-1 text-xs text-gray-400">Underlag från {areaSourceLabel.toLocaleLowerCase('sv-SE')}.</p>}
              {areaState.state === 'error' ? <button type="button" onClick={() => { void lookupArea().catch(() => {}); }} className="mt-3 text-sm text-cyan-300 underline">Kontrollera elområdet igen</button> : null}
            </div>
          </div>
        </div>

        <section className="space-y-5 rounded-3xl border border-white/10 bg-white/[0.03] p-5 md:p-6">
          <div>
            <h3 className="text-xl font-semibold text-white">{selectedContract?.energyDirection === 'production' ? 'Din inmatade produktion' : 'Din förbrukning'}</h3>
            <p className="mt-2 text-sm leading-6 text-gray-400">
              Ingen standardförbrukning används. Du anger själv ett värde eller godkänner en uppskattning.
            </p>
          </div>

          {customerType === "private" && selectedContract?.energyDirection !== 'production' ? (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium text-white/80">Hur vill du ange förbrukningen?</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {([
                  ["known", "Jag känner till årsförbrukningen"],
                  ["estimate", "Hjälp mig uppskatta"],
                ] as const).map(([value, label]) => (
                  <label
                    key={value}
                    className={`cursor-pointer rounded-2xl border p-4 text-sm font-semibold transition ${consumptionMode === value ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-100" : "border-white/10 bg-black/20 text-gray-300"}`}
                  >
                    <input
                      className="sr-only"
                      type="radio"
                      name="calculator_consumption_mode"
                      checked={consumptionMode === value}
                      onChange={() => changeConsumptionMode(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          {effectiveConsumptionMode === "known" ? (
            <div className="max-w-xl space-y-2">
              <label htmlFor="calculator-annual-kwh" className="text-sm font-medium text-white/80">
                {selectedContract?.energyDirection === 'production' ? "Uppskattad årlig inmatning" : customerType === "business" ? "Uppskattad årsförbrukning" : "Årsförbrukning"} (kWh/år)
              </label>
              <input
                id="calculator-annual-kwh"
                type="number"
                value={annualKwhInput}
                min={100}
                max={2400000}
                placeholder="Till exempel 5000"
                onChange={(event) => {
                  const value = event.target.value;
                  setAnnualByDirection(previous => ({ ...previous, [direction]: value }));
                  clearQuote();
                }}
                className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none transition placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
              />
              <p className="text-xs leading-5 text-white/75">
                Du hittar normalt årsförbrukningen på din senaste el- eller nätfaktura.
              </p>
              {consumptionProfile ? (
                <p className="text-sm font-medium text-cyan-200">
                  Motsvarar cirka {consumptionProfile.monthly_kwh.toLocaleString("sv-SE", { maximumFractionDigits: 0 })} kWh per månad.
                </p>
              ) : null}
            </div>
          ) : null}

          {effectiveConsumptionMode === "estimate" ? (
            <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="calculator-housing-type" className="text-sm font-medium text-white/80">Bostadstyp</label>
                  <select
                    id="calculator-housing-type"
                    value={housingType}
                    onChange={(event) => {
                      setHousingType(event.target.value as WebsiteHousingType | "");
                      clearQuote();
                    }}
                    className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
                  >
                    <option value="">Välj bostadstyp</option>
                    {HOUSING_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="calculator-area-sqm" className="text-sm font-medium text-white/80">Bostadsyta (m²)</label>
                  <input
                    id="calculator-area-sqm"
                    type="number"
                    min={10}
                    max={2000}
                    value={areaSqmInput}
                    placeholder="Till exempel 85"
                    onChange={(event) => updateEstimateInput(setAreaSqmInput, event.target.value)}
                    className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="calculator-heating-type" className="text-sm font-medium text-white/80">Uppvärmning</label>
                  <select
                    id="calculator-heating-type"
                    value={heatingType}
                    onChange={(event) => {
                      setHeatingType(event.target.value as WebsiteHeatingType | "");
                      clearQuote();
                    }}
                    className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
                  >
                    <option value="">Välj uppvärmning</option>
                    {HEATING_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </div>
                <div className="space-y-2">
                  <label htmlFor="calculator-household-size" className="text-sm font-medium text-white/80">Personer i hushållet</label>
                  <input
                    id="calculator-household-size"
                    type="number"
                    min={1}
                    max={20}
                    value={householdSizeInput}
                    placeholder="Till exempel 2"
                    onChange={(event) => updateEstimateInput(setHouseholdSizeInput, event.target.value)}
                    className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none placeholder:text-white/30 focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
                  />
                </div>
              </div>

              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-white/80">Större elanvändare (valfritt)</legend>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {EXTRA_OPTIONS.map((option) => (
                    <label key={option.value} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-3 text-sm text-gray-300">
                      <input
                        type="checkbox"
                        checked={extras.includes(option.value)}
                        onChange={() => toggleExtra(option.value)}
                        className="h-4 w-4 accent-cyan-400"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>

              {suggestedAnnualKwh !== null ? (
                <div className="grid gap-4 rounded-2xl border border-cyan-500/25 bg-cyan-500/10 p-5 md:grid-cols-[1fr_240px] md:items-end">
                  <div>
                    <div className="text-sm font-semibold text-cyan-100">Ungefärlig årsförbrukning</div>
                    <p className="mt-2 text-sm leading-6 text-cyan-50/75">
                      Modellen föreslår {suggestedAnnualKwh.toLocaleString("sv-SE")} kWh/år. Kontrollera och justera värdet innan du räknar pris.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="calculator-estimated-annual-kwh" className="text-xs font-medium text-cyan-100">Godkänd förbrukning (kWh/år)</label>
                    <input
                      id="calculator-estimated-annual-kwh"
                      type="number"
                      min={100}
                      max={2400000}
                      value={displayedEstimatedAnnual}
                      onChange={(event) => {
                        setEstimatedAnnualOverride(event.target.value);
                        clearQuote();
                      }}
                      className="w-full rounded-xl border border-cyan-300/20 bg-black/30 px-4 py-3 text-white outline-none focus:border-cyan-300/60"
                    />
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-gray-400">
                  Välj bostadstyp, storlek, uppvärmning och antal personer för att få en uppskattning.
                </div>
              )}
            </div>
          ) : null}
        </section>

        <div className="space-y-2">
          <label htmlFor="calculator-contract" className="text-sm font-medium text-white/80">Elavtal</label>
          <select
            id="calculator-contract"
            value={selectedValue}
            onChange={(event) => setSelectedValue(event.target.value)}
            className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none transition focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
          >
            <option value="">Välj avtal</option>
            {availableContracts.map((contract) => (
              <option key={contract.value} value={contract.value}>{contract.name}</option>
            ))}
          </select>
        </div>

        {selectedContract ? (
          <section className="space-y-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5">
            <div>
              <h3 className="text-lg font-semibold text-white">Önskad avtalsstart</h3>
              <p className="mt-1 text-sm text-gray-400">
                Gridex använder automatiskt det publicerade standardpriset för avtalet. Du väljer endast när avtalet ska börja gälla.
              </p>
            </div>
            <fieldset className="space-y-3">
              <legend className="sr-only">Önskad avtalsstart</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {([
                  ["earliest_possible", "Så snart som möjligt"],
                  ["specific_date", "Välj ett specifikt datum"],
                ] as const).map(([value, label]) => (
                  <label key={value} className={`cursor-pointer rounded-2xl border p-4 text-sm font-semibold transition ${requestedStartMode === value ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-100" : "border-white/10 bg-black/20 text-gray-300"}`}>
                    <input
                      type="radio"
                      name="calculator_requested_start_mode"
                      className="sr-only"
                      checked={requestedStartMode === value}
                      onChange={() => {
                        setRequestedStartMode(value);
                        if (value === "earliest_possible") setRequestedStartDate("");
                        invalidateArea();
                        clearQuote();
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {requestedStartMode === "specific_date" ? (
                <div className="max-w-sm space-y-2">
                  <label htmlFor="calculator-requested-start-date" className="text-sm font-medium text-white/80">Startdatum</label>
                  <input
                    id="calculator-requested-start-date"
                    type="date"
                    min={stockholmCalendarDate()}
                    value={requestedStartDate}
                    onChange={(event) => {
                      setRequestedStartDate(event.target.value);
                      invalidateArea();
                      clearQuote();
                    }}
                    className="w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-white outline-none focus:border-cyan-500/40 focus:ring-2 focus:ring-cyan-500/30"
                  />
                </div>
              ) : null}
              <p className="text-xs leading-5 text-white/45">Startvalet verifieras tillsammans med det publicerade avtalet och dess pris.</p>
            </fieldset>
          </section>
        ) : null}

        {resolution?.price_area_code ? (
          <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm font-semibold text-emerald-100">
            Elområde: {resolution.price_area_code}
          </div>
        ) : null}
        {selectedContract?.priceTermsBlocked && <p className="text-sm text-amber-100" role="status">{PRICE_OPTION_TERMS_UNAVAILABLE}</p>}
        <div className="grid gap-4 md:grid-cols-[1.3fr_0.7fr]">
          <button
            type="button"
            onClick={calculate}
            disabled={loading || !hasContracts || Boolean(contractsLoadError || selectedContract?.priceTermsBlocked)}
            className="w-full rounded-2xl bg-cyan-500 py-4 font-bold text-black transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-cyan-300/70"
          >
            {loading ? "Beräknar..." : "Hämta pris"}
          </button>
          <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-4 text-sm text-gray-300">
            Kalkylen använder valt avtal, uppslaget elområde och den förbrukning du har angett eller godkänt. Rörligt pris följer marknaden enligt den valda avtalsmodellen.
          </div>
        </div>
        <div id={calculationStatusId} aria-live="polite">
          {error ? (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100">
              {error}
            </div>
          ) : null}
        </div>
        {result ? (
          <div className="pt-2" aria-live="polite">
            {persistCheckoutContext && !handoff ? <p className="mb-3 text-sm text-white/70">Teckningslänken är inte tillgänglig. Hämta ett nytt pris för att försöka igen.</p> : null}
            {handoff?.status === "pending" ? <p className="mb-3 text-sm text-white/70">Skapar teckningslänken…</p> : null}
            {handoff?.status === "recalculate" ? <p className="mb-3 text-sm text-amber-100">Hämta och granska ett nytt pris för att skapa teckningslänken.</p> : null}
            {handoff?.status === "failed" && !contractsLoadError ? (
              <div className="mb-3 space-y-2 text-sm text-amber-100">
                <p>{handoff.timedOut ? "Priset är beräknat. Teckningslänken kunde inte bekräftas i tid." : "Priset är beräknat. Teckningslänken kunde inte skapas."}</p>
                <button type="button" className="underline" onClick={() => void saveCheckoutContext(handoff.body, calculationGeneration.current, startCalculationRequest())}>
                  Försök skapa teckningslänken igen
                </button>
              </div>
            ) : null}
            <PriceResultCard
              data={result}
              updatedAt={new Date()}
              continueHref={contractsLoadError || !selectedContract ? null : persistCheckoutContext ? (handoff?.status === "ready" ? handoff.href : null) : undefined}
              onSelect={onContinue}
              onCompare={() => {
                setComparison(result);
                const control = document.getElementById('calculator-contract');
                control?.focus({ preventScroll: true });
                control?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
            />
            {comparison && comparison.contract.offer_reference !== result.contract.offer_reference &&
              comparison.energy_direction === result.energy_direction && comparison.customer_type === result.customer_type &&
              comparison.priceArea === result.priceArea && comparison.annual_consumption_kwh === result.annual_consumption_kwh &&
              comparison.start_date === result.start_date && (
                <section className="space-y-2 rounded-2xl border border-white/10 p-4 text-sm" aria-label="Jämförelse av elavtal">
                  <h3 className="font-semibold">Beräknade månadsbelopp {result.customer_type === 'business' ? 'exkl. moms' : 'inkl. moms'}</h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {[comparison, result].map((quote) => {
                      const amount = quote.customer_type === 'business' ? quote.totalMonthlyCostSek : quote.totalMonthlyCostInclVatSek;
                      const fees = quote.specification?.fees;
                      return <div key={quote.contract.offer_reference} className="rounded-xl border border-white/10 p-3">
                        <h4 className="font-medium">{quote.contract.name}</h4>
                        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                          {amount != null && <><dt>Månadsbelopp</dt><dd>{amount.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kr</dd></>}
                          {Number.isFinite(quote.pricePerKwhOre) && <><dt>Energipris exkl. moms</dt><dd>{quote.pricePerKwhOre.toLocaleString('sv-SE', { maximumFractionDigits: 4 })} öre/kWh</dd></>}
                          {fees?.monthlyFeeSek != null && <><dt>Månadsavgift {fees.vatIncluded === undefined ? '' : fees.vatIncluded ? 'inkl. moms' : 'exkl. moms'}</dt><dd>{fees.monthlyFeeSek.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kr</dd></>}
                          {quote.source_period && <><dt>Underlagsperiod</dt><dd>{quote.source_period}</dd></>}
                        </dl>
                      </div>;
                    })}
                  </div>
                </section>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-6 text-sm text-white/75">
            Fyll i adress, förbrukning och valt avtal. Sedan kan du hämta en prisberäkning.
          </div>
        )}
      </div>
    </section>
  );
}
