"use client";
import { DepositAgreementChoice } from "./deposit-agreement-choice";
import { CheckoutBareCratePicker } from "./checkout-bare-crate-picker";
import { issuedCrateReviewIssue } from "@/domain/depot-issued-crate-review-policy";
import { isUuid } from "@/domain/ids";
import { businessDateInLagos } from "@/domain/opening-business-date";
import { SetupNewCustomerForm } from "@/components/setup-new-customer-form";
import { WALK_IN, walkInPaymentMessage } from "@/domain/walk-in-sale";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isBlockedRetailDrink } from "@/domain/checkout-retail-reminder";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { previewCheckoutChangeOwed } from "@/domain/checkout-change-owed";
import { originalCheckout, type CheckoutRuntime, type RecoveredCheckoutSale } from "./checkout-runtime";
import { LEGACY_BASKET_PRICE_VERSION, FIVE_NAIRA_PRICE_VERSION } from "@/domain/exact-checkout-review";
import { exactDraftQuote, exactQuantityPreview } from "@/domain/exact-checkout-draft";
import { reviewCheckoutDraft } from "@/domain/checkout-draft-review";
import { WholesaleBottleCounter } from "@/components/wholesale-bottle-counter";
import { acceptedSaleSellingMode, checkoutPricingIssue, confirmedSaleLineMode, chooseSalePricingMessage, legacyWholesaleLooseMessage, saleLinePricingIssue } from "@/domain/sale-pricing-choice";
import { checkoutDeposit, combinedCarryReviewMatches, depositCheckoutIssueText, STANDARD_CARRY_DEPOSIT, readCarryDepositProof, type CheckoutDepositRates } from "@/domain/checkout-deposit";
import { confirmOptionalSaleDeposit, optionalSaleDepositOffer, oweEmptiesForSaleOffer } from "@/domain/optional-sale-deposit";
import { isDrinkMethod, type DrinkMethod } from "@/domain/tenant-split-payment";
import { sharedCheckoutCollectTotal } from "@/domain/shared-depot-recovery";
import { checkoutDraftStorage, type CheckoutDraftScope } from "@/domain/checkout-draft-scope";
import { CustomerForm } from "./customer-form";
import { emptyCustomer } from "@/domain/customers";
import { ProductImage } from "@/components/product-image";
import { SaleAddCustomerToggle, SaleCustomerSearch, SaleWalkInButton } from "./sale-customer-controls";
import { SaleFeedback } from "./sale-feedback";
import { SaleIcon } from "@/components/sale-icon";
import { SalePriceCheck } from "@/components/sale-price-check";
import { salePaymentTotals, debtPaymentInputError, paymentReviewIssue, needsClearHiddenOldDebtPayment, splitPaymentFromReceived, oneMethodAmountsFromReceived, returnedCashChange, reviewedSaleRemaining, creditSaleAmount } from "@/domain/sale-payment";
import { allocateSplitTender } from "@/domain/sale-tenders";
import { allocateMultiTender, emptyMultiAmounts, multiPaymentFromReceived } from "@/domain/multi-tenders";
import { MultiPaymentPanel } from "./multi-payment-panel";
import { isSaleReviewProgressMessage, saleReviewCheckingMessage, saleReviewOpeningMessage, contextualSaleReviewMessage, clearOwnSaleReviewProgress, canApplySaleBalancePreview, shouldDisableSaleDraftControls } from "@/domain/sale-review-feedback";
import { shouldFocusSaleStep } from "@/domain/sale-step-focus";
import { previousDebtAllocationIssue, saleSaveBlocker, visibleSaleStep } from "@/domain/sale-save-action";
import { useSaleDrafts } from "./sale-draft-session";
import { hasSaleWork } from "@/domain/sale-drafts";
import { PausedSales } from "./paused-sales";
import { PausedSalesLink } from "./paused-sales-link";
import { SaleEmptiesStep } from "./sale-empties-step";
import {
  matchSaleEmpties,
  allReturnedConfirmationKey,
  hasConfirmedAllReturned,
  hasNoExpectedSaleEmpties,
  missingEmptiesMessage,
} from "@/domain/sale-empties";
import {
  checkoutExtraEmptiesCombinationIssue,
  formatExtraEmptyDecision,
  hasUnresolvedExtraEmpties,
} from "@/domain/checkout-extra-empties-draft";
import { wholeNumberInputMessage } from "@/domain/sale-input";
import {
  saleNetworkMessage,
  saleSaveUncertainMessage,
  saleSessionExpiredMessage,
} from "@/domain/sale-errors";
import { formatNaira } from "@/domain/products";
import { formatSaleTicketNaira as formatWholeNaira } from "@/domain/sale-ticket-money";
import { saleCardPrice } from "@/domain/sale-card-price";
import { formatQuantity } from "@/domain/quantity";
import {
  carryCratePickerStep,
  matchesSaleCustomer,
  currentSaleFeedback,
  changeSaleCustomer,
  hasCustomerBoundSaleWork,
  saleSaveConfirmationKey,
  saleProductSetupIssue,
  priceQuantity,
  putSaleLine,
  removeSaleLine,
  salePriceUnitLabel,
  saleTotal,
  reviewedLine,
  reviewedLineTotal,
  reviewedTotal,
  type SaleCatalog,
  type SaleDraft,
  type SaleProduct,
  type SaleQuantity,
} from "@/domain/sale-builder";
function SaleDrinkImage({product}:{product:Pick<SaleProduct,"name"|"image_url">}) {
  return <ProductImage src={product.image_url} name={product.name} fallback={
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" className="size-5 text-stone-500">
      <path d="M10 3h4M10.5 3v4l-2 3v9a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2v-9l-2-3V3M8.5 12h7M8.5 16h7"/>
    </svg>
  }/>;
}

function selectDefaultZero(event: { currentTarget: HTMLInputElement }) {
  if (event.currentTarget.value === "0") event.currentTarget.select();
}

export function SaleBuilder({
  ownerId,
  initialCatalog,
}: {
  ownerId: string;
  initialCatalog: SaleCatalog;
}) {
  return <CheckoutScreen scope={{kind:"shop",ownerId}} initialCatalog={initialCatalog} runtime={originalCheckout} />;
}

type CheckoutScreenProps = {
  scope: CheckoutDraftScope;
  initialCatalog: SaleCatalog;
  runtime: CheckoutRuntime;
  initiallyShowPaused?: boolean;
};
export function CheckoutScreen(props: CheckoutScreenProps) {
  if(props.runtime.kind!==props.scope.kind) throw new Error("Checkout transport does not match the selected depot.");
  // Even an in-place owner/depot switch must drop the previous view state.
  return <CheckoutSurface key={checkoutDraftStorage(props.scope).key} {...props} />;
}

// Do not let a visible, unhydrated customer choice swallow the first tap.
const subscribeCheckoutClient = () => () => undefined;
const checkoutClientSnapshot = () => true;
const checkoutServerSnapshot = () => false;

function CheckoutSurface({scope,initialCatalog,runtime,initiallyShowPaused=false}: CheckoutScreenProps) {
  const checkoutClientReady = useSyncExternalStore(
    subscribeCheckoutClient, checkoutClientSnapshot, checkoutServerSnapshot,
  );
  const {ownerId}=scope;
  const {refreshSaleCatalog,saveSale,recoverSale,requestSaleReview,readBalance,links}=runtime;
  const sales = useSaleDrafts(scope);
  const { draft } = sales;
  const [newCustomer, setNewCustomer] = useState<{
    id: string;
    draftId: string | null;
    closing?: true;
  } | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [removeLineId, setRemoveLineId] = useState<string | null>(null);
  const [requestedMode, setRequestedMode] = useState<"wholesale" | "retail" | null>(null);
  const [requestedPaymentMode, setRequestedPaymentMode] = useState<"single" | "split" | "multi" | null>(null);
  const [requestedSingleMethod, setRequestedSingleMethod] = useState<"cash" | "transfer" | "pos" | null>(null);
  const [requestedCustomerId, setRequestedCustomerId] = useState<string | null>(null);
  const [confirmNewCustomer, setConfirmNewCustomer] = useState(false);
  const [confirmedSaveKey, setConfirmedSaveKey] = useState<string | null>(null);
  const savedEditingLine = draft.lines.find((line) => line.productId === draft.editingId);
  const pricingMode = acceptedSaleSellingMode(draft.editingPricingChoice) ?? confirmedSaleLineMode(savedEditingLine);
  const browsingMode = acceptedSaleSellingMode(draft.salePricingChoice);
  const exactPricing = runtime.exactPricing === true;
  const priceContract = exactPricing ? "exact" : "legacy";
  const exactPriceVersion = runtime.exactPriceVersion ?? LEGACY_BASKET_PRICE_VERSION;
  const hasSeparateLooseRate=draft.lines.some(line=>line.loosePriceMode!==undefined);
  const pricingIssue = checkoutPricingIssue(draft, priceContract) ?? (hasSeparateLooseRate && (!runtime.looseRetailPriceEnabled || exactPriceVersion!==FIVE_NAIRA_PRICE_VERSION) ? "Reopen the drink to review its loose-bottle price." : null);
  const roundPerLine = exactPricing && exactPriceVersion !== LEGACY_BASKET_PRICE_VERSION;
  const walkIn = scope.kind === "depot" && draft.customerId === WALK_IN;
  const splitEnabled = runtime.splitEnabled && !walkIn;
  const multiEnabled = runtime.multiEnabled && !walkIn;
  const [catalog, setCatalog] = useState(initialCatalog);
  const [depositRates,setDepositRates]=useState<CheckoutDepositRates|null>(runtime.initialDepositRates??null);
  const refreshingDepositPrices = useRef(false);
  const [message, setMessage] = useState("");
  const [missingReceiptFor, setMissingReceiptFor] = useState<string | null>(null);
  const [confirmCloseFor, setConfirmCloseFor] = useState<string | null>(null);
  const closingReceipt = useRef(false);
  const [notice, setNotice] = useState("");
  const [showPausedSales, setShowPausedSales] = useState(initiallyShowPaused);
  const [oldDebt, setOldDebt] = useState<{ key: string; amount: number } | null>(null);
  const [debtError, setDebtError] = useState<{ key: string; message: string } | null>(null);
  const [debtRefresh, setDebtRefresh] = useState(0);
  // A slower background balance preview must never overwrite a fresh,
  // authoritative Review response, even if it resolves on the next tick.
  const debtPreviewGeneration = useRef(0);
  const debtPreviewAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [cancelDraftId, setCancelDraftId] = useState<string | null>(null);
  const keepSaleButton = useRef<HTMLButtonElement>(null);
  const cancelSaleButton = useRef<HTMLButtonElement>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [recoveredReceipt, setRecoveredReceipt] = useState<(RecoveredCheckoutSale & { customerId?: string }) | null>(null);
  const [depotDepositMethod,setDepotDepositMethod]=useState<DrinkMethod|"">("");
  const [checkedDepotDeposit,setCheckedDepotDeposit]=useState<string|null>(null);
  const [saved, setSaved] = useState<{
    id: string;
    total: number;
    paid: number;
    owing: number;
    customer: string;
    oldDebtPaid: number;
    oldDebtReceiptRequestId: string | null;
    balanceAfter: number;
    name: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const retailReminderSaves = useRef(new Map<string, Promise<boolean>>());
  // Review is an independent, abortable HTTP read, not a Server Action.
  // A different checkout transition must never silently swallow Review taps.
  const [reviewBusy, setReviewBusy] = useState(false);
  const reviewBusyRef = useRef(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const drinkSearch = useRef<HTMLInputElement>(null);
  const previousStep = useRef<{ step: string; activeId: string | null } | null>(null);
  const activeId = sales.state.active
    ? `${sales.state.active.id}:${sales.state.active.resumedAt ?? ""}`
    : null;
  const reviewFeedbackAttempt = useRef(0);
  const [reviewFeedbackContext, setReviewFeedbackContext] = useState<{ customerId: string | null; activeId: string | null }>({ customerId: draft.customerId, activeId });
  const checkoutContext = useRef({ customerId: draft.customerId, activeId, step: draft.step });
  useEffect(() => {
    checkoutContext.current = { customerId: draft.customerId, activeId, step: draft.step };
  }, [draft.customerId, draft.step, activeId]);
  const [verifiedId, setVerifiedId] = useState<string | null>(null);
  const [checkError, setCheckError] = useState("");
  const [checkAttempt, setCheckAttempt] = useState(0);
  const ready = activeId === null || verifiedId === activeId;
  const saveUncertain = sales.state.active?.saveUncertain === true;
  const saleHasWork = Boolean(sales.state.active && hasSaleWork(draft));
  const confirmCancel = Boolean(cancelDraftId && cancelDraftId === sales.state.active?.id);
  useEffect(() => {
    if (confirmCancel) keepSaleButton.current?.focus();
  }, [confirmCancel]);
  useEffect(() => {
    if (!activeId) return;
    let current = true;
    refreshSaleCatalog()
      .then((response) => {
        if (!current) return;
        if ("error" in response) {
          if (response.code === "session_expired") {
            setSessionExpired(true);
            setCheckError(saleSessionExpiredMessage);
          } else {
            setCheckError(response.error ?? saleNetworkMessage);
          }
          return;
        }
        setCatalog(response.catalog);
        setVerifiedId(activeId);
        setCheckError("");
        setSessionExpired(false);
      })
      .catch(() => {
        if (current) setCheckError(saleNetworkMessage);
      });
    return () => {
      current = false;
    };
  }, [activeId, checkAttempt, refreshSaleCatalog]);

  const customer = catalog.customers.find((c) => c.id === draft.customerId);
  const visibleMessage = currentSaleFeedback(message, customer?.id ?? null);
  const product = catalog.products.find((p) => p.id === draft.editingId);
  function update(patch: Parameters<typeof sales.update>[0]) {
    if (sessionExpired) {
      setMessage(saleSessionExpiredMessage);
      return;
    }
    if (saveUncertain) {
      setMessage(saleSaveUncertainMessage);
      return;
    }
    void sales.update(patch);
    setConfirmedSaveKey(null);
    setRemoveLineId(null);
    setRequestedMode(null);
    setRequestedPaymentMode(null);
    setRequestedSingleMethod(null);
    setRequestedCustomerId(null);
    setConfirmNewCustomer(false);
    setMessage("");
    setNotice("");
    setCancelDraftId(null);
  }
  function setPaymentModeSafely(next: "single" | "split" | "multi") {
    if (draft.paymentMode === next) return;
    const hasPayment = draft.paymentMode === "split"
      ? draft.splitCash !== "0" || draft.splitTransfer !== "0" || draft.oldDebtPaid !== "0"
      : draft.paymentMode === "multi"
        ? Object.values(draft.multiReceived).some(v => v !== "0") ||
          Object.values(draft.multiOldDebt).some(v => v !== "0")
        : Number(draft.paid) > 0 || Number(draft.oldDebtPaid) > 0;
    if (hasPayment) {
      setRequestedPaymentMode(next);
      return;
    }
    applyPaymentMode(next);
  }
  function chooseSingleMethod(method: "cash" | "transfer" | "pos") {
    if (draft.paymentMode === "single" && draft.paymentMethod === method) return;
    if (draft.paymentMode === "multi" && draft.multiMethods.filter(m => Number(draft.multiReceived[m]) > 0).length > 1) {
      setMessage("More than one payment method has money entered. Remove the extra method before switching to one.");
      return;
    }
    if (draft.paymentMode === "split" && Number(draft.splitCash) > 0 && Number(draft.splitTransfer) > 0) {
      setMessage("Cash and Transfer are both recorded. Correct the amounts first; do not label both as one method.");
      return;
    }
    const hasPayment = Number(draft.paid) > 0 || Number(draft.oldDebtPaid) > 0 ||
      Number(draft.splitCash) > 0 || Number(draft.splitTransfer) > 0;
    if (hasPayment && (draft.paymentMode !== "single" || Boolean(draft.paymentMethod))) {
      setRequestedPaymentMode("single");
      setRequestedSingleMethod(method);
      return;
    }
    if (draft.paymentMode === "single") update({ paymentMethod: method });
    else applyPaymentMode("single", method);
  }
  function applyPaymentMode(next: "single" | "split" | "multi", method: "cash" | "transfer" | "pos" | "" = "") {
    if (next === "multi") {
      const validMethod = ["cash", "transfer", "pos"].includes(draft.paymentMethod)
        ? draft.paymentMethod as "cash" | "transfer" | "pos" : null;
      if (draft.paymentMode === "split") {
        try {
          const legs = allocateSplitTender(Number(draft.paid), Number(draft.oldDebtPaid), {
            cash: draft.splitCash, transfer: draft.splitTransfer,
            ...(draft.splitCashToSale ? { cashToSale: draft.splitCashToSale } : {}),
          });
          update({ paymentMode: "multi", paymentMethod: "mixed",
            multiMethods: ["cash", "transfer"],
            multiReceived: {cash: draft.splitCash, transfer: draft.splitTransfer, pos: "0"},
            multiOldDebt: {cash: String(legs[0].oldDebtAmount), transfer: String(legs[1].oldDebtAmount), pos: "0"} });
        } catch {
          setMessage("Correct the Cash and Transfer amounts before switching to multiple methods.");
        }
        return;
      }
      update({ paymentMode: "multi", paymentMethod: "mixed",
        multiMethods: validMethod ? [validMethod] : [],
        multiReceived: { ...emptyMultiAmounts(), ...(validMethod ? { [validMethod]: String(Number(draft.paid) + Number(draft.oldDebtPaid)) } : {}) },
        multiOldDebt: { ...emptyMultiAmounts(), ...(validMethod ? { [validMethod]: draft.oldDebtPaid } : {}) },
      });
    } else if (next === "split")
      update({ paymentMode: "split", paymentMethod: "mixed", paid: "0",
        oldDebtPaid: "0", splitCash: "0", splitTransfer: "0", splitCashToSale: "" });
    else if (draft.paymentMode === "single") {
      // Changing only the tender method must NEVER reset entered money.
      update({ paymentMethod: method });
    } else {
      if (draft.paymentMode === "multi") {
        const positive = draft.multiMethods.filter(m => Number(draft.multiReceived[m]) > 0);
        if (positive.length > 1) {
          setMessage("Remove extra payment methods before choosing one.");
          return;
        }
        const selected = positive[0];
        if (selected && selected !== method) {
          setMessage("The recorded payment is " + selected.toUpperCase() + ". Choose the same method before continuing.");
          return;
        }
        const received = selected ? Number(draft.multiReceived[selected]) : 0;
        const old = selected ? Number(draft.multiOldDebt[selected]) : 0;
        if (!Number.isSafeInteger(received) || !Number.isSafeInteger(old) || old > received) {
          setMessage("Correct the received and previous-debt amounts first.");
          return;
        }
        update({ paymentMode: "single", paymentMethod: method,
          paid: String(received - old), oldDebtPaid: String(old),
          multiMethods: [], multiReceived: emptyMultiAmounts(), multiOldDebt: emptyMultiAmounts() });
        return;
      }
      if (Number(draft.splitCash) > 0 && Number(draft.splitTransfer) > 0) {
        setMessage("Keep Cash and Transfer separate. Do not record both as one method.");
        return;
      }
      // Never carry a stale planned paid amount out of a resumed split draft.
      // Invalid received amounts are explicitly discarded, not silently
      // recorded as a valid one-method payment.
      const entry = splitPaymentFromReceived({
        saleTotal: total, oldDebt: oldDebtAmount, oldDebtPaid: draft.oldDebtPaid,
        cash: draft.splitCash, transfer: draft.splitTransfer,
      });
      update({ paymentMode: "single", paymentMethod: method,
        ...oneMethodAmountsFromReceived(entry),
        splitCash: "0", splitTransfer: "0", splitCashToSale: "" });
    }
  }
  function useMultiSingle(method: "cash" | "transfer" | "pos" | "") {
    const positives = draft.multiMethods.filter(m => Number(draft.multiReceived[m]) > 0);
    if (positives.length > 1 || (method && positives.length === 1 && positives[0] !== method)) {
      setMessage("Keep the recorded methods separate. Remove an extra method first.");
      return;
    }
    const received = method ? Number(draft.multiReceived[method]) : 0;
    const towardOld = method ? Number(draft.multiOldDebt[method]) : 0;
    if (!Number.isSafeInteger(received) || !Number.isSafeInteger(towardOld) ||
        towardOld < 0 || received < towardOld) {
      setMessage("Correct the payment amounts first.");
      return;
    }
    update({ paymentMode: "single", paymentMethod: method,
      paid: String(received - towardOld), oldDebtPaid: String(towardOld),
      multiMethods: [], multiReceived: emptyMultiAmounts(), multiOldDebt: emptyMultiAmounts() });
  }
  // Keep entered money and sale-paid ledger fields in one atomic draft patch.
  // An invalid/incomplete input stays editable, but never creates a new paid amount.
  function updateSplitTender(field: "splitCash" | "splitTransfer", raw: string) {
    const cash = field === "splitCash" ? raw : draft.splitCash;
    const transfer = field === "splitTransfer" ? raw : draft.splitTransfer;
    const entry = splitPaymentFromReceived({
      saleTotal: total, oldDebt: oldDebtAmount,
      oldDebtPaid: draft.oldDebtPaid, cash, transfer,
    });
    update({
      [field]: raw,
      ...(entry.issue === null && entry.salePaid !== null
        ? { paid: String(entry.salePaid) } : {}),
    });
  }
  function updateSplitOldDebt(raw: string) {
    const entry = splitPaymentFromReceived({
      saleTotal: total, oldDebt: oldDebtAmount,
      oldDebtPaid: raw, cash: draft.splitCash, transfer: draft.splitTransfer,
    });
    update({
      oldDebtPaid: raw,
      splitCashToSale: "",
      ...(entry.issue === null && entry.salePaid !== null
        ? { paid: String(entry.salePaid) } : {}),
    });
  }
  function rememberMissingRetailPrice(productId: string): Promise<boolean> {
    if (runtime.readOnly || !runtime.rememberBlockedRetailPrice) return Promise.resolve(false);
    const existing = retailReminderSaves.current.get(productId);
    if (existing) return existing;
    const saved = runtime.rememberBlockedRetailPrice(productId).catch(() => false);
    retailReminderSaves.current.set(productId, saved);
    void saved.then(ok => {
      if (!ok && retailReminderSaves.current.get(productId) === saved) {
        retailReminderSaves.current.delete(productId);
      }
    });
    return saved;
  }

  function reportBlockedRetailPrice(productId: string) {
    const text = "This drink has no retail bottle price.";
    setMessage(text);
    void rememberMissingRetailPrice(productId).then(ok => {
      if (ok) setMessage(current => current === text ? text + " Added to Needs attention on Home." : current);
    });
  }

  async function openMissingRetailPrice(productId: string) {
    const href = links.sellingPrices?.(productId, "bottle");
    if (!href) return;
    await rememberMissingRetailPrice(productId);
    router.push(href);
  }

  function edit(p: SaleProduct) {
    const existing = draft.lines.find((line) => line.productId === p.id);
    if (!existing && !browsingMode) {
      setMessage(chooseSalePricingMessage);
      return;
    }
    const setupIssue = saleProductSetupIssue(p);
    if (setupIssue) {
      setMessage(`${p.name}: ${setupIssue}`);
      return;
    }
    if (draft.editingId === p.id) {
      update({ step: "quantity" });
      return;
    }
    const q = existing?.quantity;
    const mode = existing ? confirmedSaleLineMode(existing) : browsingMode;
    if (!existing && isBlockedRetailDrink(mode, p.bottle_price, setupIssue)) {
      reportBlockedRetailPrice(p.id);
      return;
    }
    update({
      editingPricingChoice: mode,
      editingLoosePriceMode: existing?.loosePriceMode,
      step: "quantity",
      editingId: p.id,
      crates: String(q?.crates ?? 0),
      fraction: q?.fraction ?? 0,
      eighths: q?.eighths ?? 0,
      bottles: String(q?.bottles ?? 0),
    });

  }
  // Leaving the quantity screen never changes a line already in the sale.
  function backToDrinks() {
    update({ step: "drinks", editingId: "", editingPricingChoice: undefined, editingLoosePriceMode: undefined, crates: "0", fraction: 0, eighths: 0, bottles: "0" });
  }
  function requestQuantityMode(next: "wholesale" | "retail") {
    if (product && isBlockedRetailDrink(next, product.bottle_price, saleProductSetupIssue(product))) {
      reportBlockedRetailPrice(product.id);
      return;
    }
    if (next === pricingMode) return;
    if (!pricingMode) {
      // Confirm an older draft without changing its quantities or quoted prices.
      update({ editingPricingChoice: next, editingLoosePriceMode: undefined, ...(browsingMode ? {} : { salePricingChoice: next }) });
      return;
    }
    if (Number(draft.crates) > 0 || Number(draft.bottles) > 0 || draft.fraction > 0 || (draft.eighths ?? 0) > 0) {
      setRequestedMode(next);
      return;
    }
    update({ editingPricingChoice: next, editingLoosePriceMode: undefined, crates: "0", fraction: 0, eighths: 0, bottles: "0" });
  }
  function quantity(): SaleQuantity {
    if (!/^\d+$/.test(draft.crates) || !/^\d+$/.test(draft.bottles))
      throw new Error("Enter whole numbers, zero or more.");
    return {
      crates: Number(draft.crates),
      fraction: draft.fraction,
      ...(draft.eighths ? { eighths: draft.eighths } : {}),
      bottles: Number(draft.bottles),
    };
  }
  const priceSelection: typeof priceQuantity = (p,q) => {
    if (!pricingMode) throw new Error(chooseSalePricingMessage);
    if (draft.editingLoosePriceMode !== undefined && !runtime.looseRetailPriceEnabled) throw new Error("Separate loose-bottle pricing is not available. Review this drink.");
    const issue = saleLinePricingIssue(priceContract, pricingMode, q, draft.editingLoosePriceMode);
    if (issue) throw new Error(issue);
    return exactPricing ? exactQuantityPreview(p,q,pricingMode,exactPriceVersion,draft.editingLoosePriceMode) : priceQuantity(p,q);
  };
  const cratesInputError = wholeNumberInputMessage(
    draft.crates,
    "whole crates",
  );
  const bottlesInputError = wholeNumberInputMessage(
    draft.bottles,
    "exact bottles",
  );
  function canIncreaseQuantity(field: "crates" | "bottles") {
    if (!product || cratesInputError || bottlesInputError) return false;
    try {
      const current = quantity();
      priceSelection(product, { ...current, [field]: current[field] + 1 });
      return true;
    } catch {
      return false;
    }
  }
  function changeNumber(field: "crates" | "bottles", amount: -1 | 1) {
    const current = field === "crates" ? draft.crates : draft.bottles;
    if (!/^\d+$/.test(current)) return;
    const next = Number(current) + amount;
    if (!Number.isSafeInteger(next) || next < 0) return;
    if (amount > 0 && !canIncreaseQuantity(field)) return;
    update({ [field]: String(next) });
  }
  const hasSelectedQuantity = Number(draft.crates) > 0 || Number(draft.bottles) > 0 ||
    draft.fraction > 0 || (draft.eighths ?? 0) > 0;
  let preview: ReturnType<typeof priceQuantity> | undefined;
  let quantityError = "";
  if (!saveUncertain && pricingMode && product && hasSelectedQuantity && !cratesInputError && !bottlesInputError)
    try {
      preview = priceSelection(product, quantity());
    } catch (error) {
      quantityError = (error as Error).message;
    }
  const selectedCrates = preview ? Number(draft.crates) : 0;
  const selectedRemainder = preview && product
    ? preview.totalBottles - selectedCrates * product.bottles_per_crate
    : 0;
  const selectedQuantityText = [
    selectedCrates > 0 ? `${selectedCrates} ${selectedCrates === 1 ? "crate" : "crates"}` : "",
    selectedRemainder > 0 ? `${selectedRemainder} ${selectedRemainder === 1 ? "bottle" : "bottles"}` : "",
  ].filter(Boolean).join(" + ");
  const quietQuantitySummary = exactPricing && pricingMode === "wholesale";
  const quantitySummary = preview && (
    <div role="status" aria-label="Selected quantity"
      className={"flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg px-3 py-2.5 " +
        (quietQuantitySummary ? "bg-[var(--surface-soft)] text-foreground" : "bg-emerald-50 text-emerald-950")}>
      <p className="min-w-0 break-words text-base font-bold leading-tight tabular-nums">
        {pricingMode === "retail" ? `${preview.totalBottles} ${preview.totalBottles === 1 ? "bottle" : "bottles"} at retail price` : selectedQuantityText}
      </p>
      <p className="text-base font-bold tabular-nums">{(roundPerLine ? formatWholeNaira : formatNaira)(preview.lineTotal)}</p>
      {pricingMode === "wholesale" && (draft.fraction > 0 || (draft.eighths ?? 0) > 0) && (
        <p className="basis-full text-xs leading-tight">Priced as {salePriceUnitLabel(quantity())} · {preview.totalBottles} {preview.totalBottles === 1 ? "bottle" : "bottles"} total</p>
      )}
    </div>
  );
  let total: number | undefined;
  try {
    if (!pricingIssue && !saveUncertain) total = exactPricing && draft.lines.length
      ? Number(exactDraftQuote(draft.lines,catalog.products,exactPriceVersion).totalKobo)/100
      : saleTotal(draft.lines, catalog.products);
  } catch {
    /* Each affected line is explained below. */
  }
  const latestSaleLine = draft.lines.at(-1);
  const latestSaleDrink = latestSaleLine && catalog.products.find((item) => item.id === latestSaleLine.productId);
  let reviewTotal: number | undefined;
  let reviewedExact: ReturnType<typeof exactDraftQuote> | undefined;
  try {
    if (!pricingIssue && !saveUncertain) {
      if (exactPricing) reviewedExact=exactDraftQuote(draft.lines,undefined,exactPriceVersion);
      reviewTotal = reviewedExact ? Number(reviewedExact.totalKobo)/100 : reviewedTotal(draft.lines);
    }
  } catch {
    /* Review requires a fresh snapshot. */
  }
  let emptiesReview: ReturnType<typeof matchSaleEmpties> | undefined;
  try {
    emptiesReview = matchSaleEmpties(draft, catalog);
  } catch {
    /* The empties step explains what needs to be corrected. */
  }
  const nextSkipsEmpties = draft.emptiesV2.mode === "exact" &&
    Boolean(emptiesReview && hasNoExpectedSaleEmpties(emptiesReview));
  const emptiesNeedConfirmation = draft.emptiesV2.mode === "exact" &&
    (!emptiesReview || !hasConfirmedAllReturned(draft, emptiesReview));
  const paymentInputError = (() => {
    const inputError = wholeNumberInputMessage(draft.paid, "amount paid");
    if (inputError) return inputError;
    if (total !== undefined && Number(draft.paid) > total)
      return `Amount paid cannot be more than ${formatNaira(total)}.`;
    return "";
  })();

  const pricingVersion = exactPricing ? exactPriceVersion : null;
  const draftReview = () => reviewCheckoutDraft(draft, catalog, pricingVersion);

  async function quickCheck() {
    if (pricingIssue) {
      setMessage(pricingIssue);
      return;
    }
    // The catalogue was loaded by the server for this visit and refreshed in
    // the background. Don't wait for another full network fetch just to show
    // empty-return questions. The payment review fetches fresh prices, stock
    // and customer debt, and the sale RPC independently validates again.
    const checked = draftReview();
    if (checked.warnings.length) {
      setMessage(checked.warnings[0]);
      return;
    }
    let expected: ReturnType<typeof matchSaleEmpties>;
    try {
      expected = matchSaleEmpties({
        ...draft, emptiesV2: { ...draft.emptiesV2, mode: "exact", decisions: [] },
      }, catalog);
    } catch (cause) {
      await sales.update({ step: "empties" });
      setMessage(cause instanceof Error ? cause.message : "Check the empty crates and empty bottles.");
      return;
    }
    const skipEmpties = draft.emptiesV2.mode === "exact" && hasNoExpectedSaleEmpties(expected);
    const updated = await sales.update(skipEmpties
      ? {
          step: "payment",
          emptiesV2: {
            ...draft.emptiesV2, mode: "exact", decisions: [],
            confirmedAllReturned: allReturnedConfirmationKey(draft, expected),
          },
        }
      : { step: "empties" });
    if (!updated) {
      setMessage("Could not save this step on your device. Try again.");
      return;
    }
    setMessage("");
    setNotice("");
  }
  function available(p: SaleProduct) {
    return p.available === null
      ? "Stock not recorded"
      : p.available === 0
        ? "Out of stock"
        : `Available: ${formatQuantity(p.available, p.bottles_per_crate)}`;
  }
  const step = visibleSaleStep({
    customerAvailable: Boolean(customer), saveUncertain,
    draftStep: !saveUncertain && pricingIssue && ["empties", "payment", "review"].includes(draft.step)
      ? "drinks" : draft.step,
  });
  const paymentDisplayMessage = contextualSaleReviewMessage(visibleMessage,
    reviewFeedbackContext, { customerId: draft.customerId, activeId, step });
  const customerToCheck = customer?.id ?? null;
  const debtKey = customerToCheck && (step === "payment" || step === "review")
    ? `${customerToCheck}:${debtRefresh}`
    : null;
  useEffect(() => {
    if (!customerToCheck || !debtKey) return;
    let current = true;
    const generation = ++debtPreviewGeneration.current;
    const controller = new AbortController();
    debtPreviewAbort.current = controller;
    const canApply = () => canApplySaleBalancePreview(generation, debtPreviewGeneration.current, current);
    // Unlike a Server Function, this independent HTTP request can be aborted.
    // A stalled read must never trap the customer on this payment screen.
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    void (async () => {
      try {
        const response = await readBalance(customerToCheck,controller.signal);
        const payload: unknown = await response.json();
        if (!canApply()) return;
        if (response.status === 401 || response.status === 403) {
          setSessionExpired(true);
          setMessage(saleSessionExpiredMessage);
          return;
        }
        if (!response.ok) {
          const explanation = typeof payload === "object" && payload !== null && "error" in payload
            && typeof payload.error === "string"
            ? payload.error : "Could not load the previous balance. Try again.";
          setDebtError({ key: debtKey, message: explanation });
          return;
        }
        const amount = typeof payload === "object" && payload !== null && "amount" in payload
          ? payload.amount : null;
        if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) {
          setDebtError({ key: debtKey, message: "Could not verify the previous balance. Try again." });
          return;
        }
        setOldDebt({ key: debtKey, amount });
        setDebtError(null);
      } catch {
        if (canApply()) {
          setDebtError({
            key: debtKey,
            message: controller.signal.aborted
              ? "Balance check took too long. Try again."
              : "Could not load the previous balance. Try again.",
          });
        }
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => {
      current = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [customerToCheck, debtKey, readBalance]);
  const debtErrorMessage = debtError?.key === debtKey ? debtError.message : "";
  const debtChecking = Boolean(debtKey && oldDebt?.key !== debtKey && !debtErrorMessage);
  const oldDebtAmount = debtKey && oldDebt?.key === debtKey ? oldDebt.amount : null;
  const [extraCrateChoice,setExtraCrateChoice]=useState<{draftId:string;crateTypeId:string}|null>(null);
  const selectedExtraCrate=activeId!==null && extraCrateChoice?.draftId===activeId ? extraCrateChoice.crateTypeId : "";
  const pickedExtraCrate=runtime.issuedCrates?.find(c=>c.crateTypeId===(draft.issuedCrate?.crateTypeId??selectedExtraCrate));
  const candidateIssuedChange=draft.bareCrates===undefined && runtime.issuedCrates && draft.paymentMode==="multi" && draft.oldDebtPaid==="0" &&
    draft.multiMethods.length===2 && draft.multiMethods.includes("cash") && draft.multiMethods.includes("transfer")
    ? previewCheckoutChangeOwed({methods:draft.multiMethods,received:draft.multiReceived,
      towardOldDebt:draft.multiOldDebt,namedCustomer:Boolean(customer&&!walkIn),changeStillOwed:true,saleTotal:total??0})
    : null;
  const heldExtraCrate=draft.issuedCrate;
  const issuedChange=heldExtraCrate && pickedExtraCrate && candidateIssuedChange &&
    heldExtraCrate.exactPriceVersion===(exactPricing?exactPriceVersion:undefined) &&
    heldExtraCrate.emptiesKey===draft.oweEmptiesKey && draft.optionalDepositKey===undefined &&
    heldExtraCrate.cashReceived===draft.multiReceived.cash && heldExtraCrate.transferReceived===draft.multiReceived.transfer &&
    heldExtraCrate.observedStock===pickedExtraCrate.observedStock
    ? candidateIssuedChange : null;
  const oldDebtInputError = debtPaymentInputError(draft.oldDebtPaid, oldDebtAmount);
  const multiEntry = issuedChange ? {received:issuedChange.totalReceived,salePaid:issuedChange.salePaid,oldDebtPaid:0,issue:null}
    : multiEnabled && draft.paymentMode === "multi" ? multiPaymentFromReceived({
    methods: draft.multiMethods, received: draft.multiReceived, towardOldDebt: draft.multiOldDebt,
    saleTotal: total, verifiedOldDebt: oldDebtAmount,
  }) : null;
  const multiEntryNeedsSync = !!multiEntry && multiEntry.issue === null &&
    (multiEntry.salePaid !== Number(draft.paid) || multiEntry.oldDebtPaid !== Number(draft.oldDebtPaid));
  const splitEntry = splitEnabled && draft.paymentMode === "split" ? splitPaymentFromReceived({
    saleTotal: total, oldDebt: oldDebtAmount,
    oldDebtPaid: draft.oldDebtPaid, cash: draft.splitCash, transfer: draft.splitTransfer,
  }) : null;
  const splitConversionPreview = draft.paymentMode === "split" ?
    splitPaymentFromReceived({
      saleTotal: total, oldDebt: oldDebtAmount,
      oldDebtPaid: draft.oldDebtPaid, cash: draft.splitCash, transfer: draft.splitTransfer,
    }) : null;
  const splitEntryNeedsSync = !!splitEntry && splitEntry.issue === null &&
    splitEntry.salePaid !== Number(draft.paid);
  // activeId is a UI coordination key (request ID plus resume time).
  // Settlement choices are bound to the UUID that the save uses.
  const saleRequestId = sales.state.active?.id;
  // Older drafts choose a date at Review. Bind a one-off choice now to
  // the same Lagos business date that the request will carry at save.
  const emptiesChoiceDate = draft.businessDate || businessDateInLagos();
  const allowOptionalDeposit = runtime.optionalDepositEnabled === true &&
    !runtime.readOnly && !walkIn && scope.kind === "depot" && Boolean(customer && saleRequestId);
  const combinedReady = runtime.combinedCarryDepositEnabled===true && runtime.depositAgreementEnabled===true &&
    scope.kind==="depot" && Boolean(customer && !walkIn) && !runtime.readOnly;
  const carryForDeposit=combinedReady && draft.bareCrates!==undefined ? draft.bareCrates : undefined;
  const combinedSelection=carryForDeposit!==undefined && carryForDeposit!==null && carryForDeposit.length>0;
  // New sale deposit terms are redeemable for returned pieces. The seller
  // chooses when to actually pay on the Returns screen. Old choices remain
  // bound to their original quote/key until the seller starts a new choice.
  const newDepositTerms=runtime.depositAgreementEnabled===true && scope.kind==="depot" &&
    !runtime.readOnly && !walkIn && Boolean(customer) && draft.issuedCrate===undefined &&
    draft.extraEmpties===undefined && (draft.bareCrates===undefined || combinedSelection) &&
    (draft.depositAgreement===undefined || draft.depositAgreement?.refundPolicy==="per-piece" || combinedSelection) &&
    (draft.optionalDepositKey===undefined || draft.optionalDepositKey?.startsWith('["optional-sale-deposit-return-v2",')===true || combinedSelection);
  const standardOfferAgreement=newDepositTerms?STANDARD_CARRY_DEPOSIT:undefined;
  const optionalOffer = (match: ReturnType<typeof matchSaleEmpties>) =>
    scope.kind === "depot" && customer && saleRequestId ? optionalSaleDepositOffer({
      enabled: allowOptionalDeposit, businessId:scope.businessId, draftId:saleRequestId,
      customerId:customer.id, businessDate:emptiesChoiceDate,
      depositRequired:customer.empties_deposit_required === true, empties:match, rates:depositRates,carry:carryForDeposit,perPieceStandard:newDepositTerms,
    }) : null;
  const oweOffer = (match: ReturnType<typeof matchSaleEmpties>) =>
    scope.kind === "depot" && customer && saleRequestId && !(combinedSelection&&customer.empties_deposit_required) ? oweEmptiesForSaleOffer({
      enabled: allowOptionalDeposit,businessId:scope.businessId,draftId:saleRequestId,customerId:customer.id,
      businessDate:emptiesChoiceDate,empties:match,
    }) : null;
  const owesThisSale = typeof draft.oweEmptiesKey === "string" && !!emptiesReview &&
    oweOffer(emptiesReview) === draft.oweEmptiesKey && draft.optionalDepositKey === undefined;
  const oweChoiceStale = draft.oweEmptiesKey !== undefined && !owesThisSale;
  const optionalDeposit = confirmOptionalSaleDeposit(
    emptiesReview ? optionalOffer(emptiesReview) : null, draft.optionalDepositKey,
  );
  const agreementCanUse = runtime.depositAgreementEnabled===true && scope.kind==="depot" &&
    !runtime.readOnly && !walkIn && Boolean(emptiesReview?.hasShortage || combinedSelection) &&
    (Boolean(customer?.empties_deposit_required) && draft.optionalDepositKey===undefined ||
      optionalDeposit.status==="optional" && draft.paymentMode==="single" && Number(draft.oldDebtPaid)===0) &&
    draft.oweEmptiesKey===undefined &&
    (draft.bareCrates===undefined || (combinedSelection && draft.paymentMode==="single" && Number(draft.oldDebtPaid)===0)) &&
    draft.issuedCrate===undefined && draft.extraEmpties===undefined;
  const agreementHeld = draft.depositAgreement!==undefined && (!agreementCanUse || draft.depositAgreement===null);
  const expectedAgreement = agreementCanUse ? draft.depositAgreement??(combinedSelection?STANDARD_CARRY_DEPOSIT:undefined) : undefined;
  // Older restored carry drafts must explicitly accept their agreement before
  // any confirmation is possible; the default is a preview, not saved consent.
  const combinedAgreementMissing=agreementCanUse && combinedSelection && draft.depositAgreement===undefined;
  const depotDeposit=agreementHeld || oweChoiceStale ? {state:"blocked"} as const
    : owesThisSale ? {state:"none"} as const
    : optionalDeposit.status==="optional"
    ? expectedAgreement && emptiesReview ? checkoutDeposit(true,emptiesReview,depositRates,expectedAgreement,carryForDeposit)
      : {state:"ready",amount:optionalDeposit.amount,revision:optionalDeposit.revision} as const
    : optionalDeposit.status==="recheck" ? {state:"blocked"} as const
    : scope.kind!=="depot"||!customer?.empties_deposit_required
      ? {state:"none"} as const
      : emptiesReview ? checkoutDeposit(true,emptiesReview,depositRates,expectedAgreement,carryForDeposit)
        : {state:"blocked"} as const;
  const oneOffPaymentBlocked = (owesThisSale || optionalDeposit.status==="optional") &&
    (Number(draft.oldDebtPaid)!==0 || (draft.paymentMode!=="single" &&
      !(owesThisSale && (issuedChange || runtime.splitOwedEmptiesEnabled===true || (draft.bareCrates!==undefined && runtime.bareCrates!==undefined)))));
  const cashChange = step === "payment" && scope.kind === "depot" && !runtime.readOnly && !saveUncertain
    ? returnedCashChange({
      method: draft.paymentMethod, mode: draft.paymentMode, amount: draft.paid,
      saleTotal: total, oldDebtPaid: draft.oldDebtPaid, depositState: depotDeposit.state,
    })
    : null;
  const reviewSalePaid = cashChange ? String(cashChange.salePaid) : draft.paid;
  const paymentBreakdown = (() => {
    if (splitEntry && (splitEntry.issue || splitEntryNeedsSync)) return null;
    if (draft.paymentMode === "multi" && (!multiEnabled || !multiEntry || multiEntry.issue || multiEntryNeedsSync))
      return null;
    if (total === undefined || (paymentInputError && !cashChange) || oldDebtInputError) return null;
    // Until a fresh balance arrives, use zero ONLY to preview what is
    // collected today when no old debt is being paid. Never display the
    // unverified final customer balance as though it were authoritative.
    if (oldDebtAmount === null && Number(draft.oldDebtPaid) !== 0) return null;
    try { return salePaymentTotals(total, Number(reviewSalePaid), oldDebtAmount ?? 0, Number(draft.oldDebtPaid)); }
    catch { return null; }
  })();
  const reviewRemaining = paymentBreakdown && !saveUncertain ? reviewedSaleRemaining(reviewTotal, draft.paid) : null;
  const creditToday = scope.kind === "depot" && !walkIn && customer && paymentBreakdown && !saveUncertain
    ? creditSaleAmount(step === "review" ? reviewTotal : total, step === "review" ? draft.paid : reviewSalePaid)
    : null;
  const collectTotal=paymentBreakdown&&depotDeposit.state!=="blocked"
    ? scope.kind==="shop" ? paymentBreakdown.collectNow
      : sharedCheckoutCollectTotal(Number(reviewSalePaid),Number(draft.oldDebtPaid),depotDeposit.state==="ready"?depotDeposit.amount:0)
    : null;
  const splitLegsPreview = (() => {
    if (!splitEnabled || draft.paymentMode !== "split") return null;
    try {
      return allocateSplitTender(Number(draft.paid), Number(draft.oldDebtPaid), {
        cash: draft.splitCash, transfer: draft.splitTransfer,
        ...(draft.splitCashToSale ? { cashToSale: draft.splitCashToSale } : {}),
      });
    } catch {
      return null;
    }
  })();
  const multiLegsPreview = (() => {
    if (owesThisSale && issuedChange) return issuedChange.saleTenders;
    if (!multiEnabled || draft.paymentMode !== "multi" || !multiEntry || multiEntry.issue) return null;
    try {
      return allocateMultiTender(Number(draft.paid), Number(draft.oldDebtPaid), {
        methods: draft.multiMethods, received: draft.multiReceived, towardOldDebt: draft.multiOldDebt,
      });
    } catch { return null; }
  })();
  const bareCrateStock=runtime.bareCrates;
  const namedCrateCustomer=scope.kind==="depot" && Boolean(customer && !walkIn);
  const hasLooseDrinks=draft.lines.some(line=>line.quantity.bottles>0||line.quantity.fraction>0||Boolean(line.quantity.eighths));
  const ordinaryCarry=runtime.ordinaryBareCratesEnabled===true && namedCrateCustomer &&
    (!customer?.empties_deposit_required || combinedReady) && draft.issuedCrate===undefined && !runtime.readOnly;
  const cratePickerStep=carryCratePickerStep(ordinaryCarry,hasLooseDrinks);
  const showCarryOnEmpties=cratePickerStep==="empties";
  const selectedBareCrates=draft.bareCrates;
  const hasBareCrateIntent=selectedBareCrates!==undefined;
  const showLegacyIssuedCrate=!hasBareCrateIntent && runtime.issuedCrates!==undefined && draft.paymentMode==="multi" &&
    (bareCrateStock===undefined || draft.issuedCrate!==undefined || Boolean(candidateIssuedChange) || Boolean(selectedExtraCrate));
  const showBareCratePicker=bareCrateStock!==undefined && draft.issuedCrate===undefined &&
    (!showLegacyIssuedCrate || !selectedExtraCrate) && namedCrateCustomer && !showCarryOnEmpties && (hasBareCrateIntent || draft.paymentMode==="split" || draft.paymentMode==="multi");
  const checkedBareCrateStock=selectedBareCrates?.every(row=>bareCrateStock?.some(crate=>
    crate.crateTypeId===row.crateTypeId && crate.pocketCount===row.pocketCount &&
    crate.family===row.family && crate.observedStock===row.observedAvailable));
  const tenderPreview = draft.paymentMode==="split" ? splitLegsPreview : draft.paymentMode==="multi" ? multiLegsPreview : null;
  const debtAllocationIssue = previousDebtAllocationIssue(scope.kind, tenderPreview,
    runtime.mixedPreviousBalanceEnabled===true && draft.bareCrates===undefined &&
    draft.extraEmpties===undefined && draft.issuedCrate===undefined &&
    draft.optionalDepositKey===undefined && draft.oweEmptiesKey===undefined);
  const extraEmptiesCombinationIssue = checkoutExtraEmptiesCombinationIssue(draft);
  const bareCrateIssue = !hasBareCrateIntent ? null
    : !bareCrateStock || scope.kind!=="depot" || runtime.readOnly
      ? "Extra crate checkout is unavailable. Pause this sale to keep the crate list."
    : !namedCrateCustomer ? "Choose a named customer before recording extra empty crates."
    : selectedBareCrates===null ? "The saved extra crates couldn’t be verified. Review the crate list again."
    : draft.issuedCrate!==undefined ? "Keep only one extra crate option for this sale."
    : !checkedBareCrateStock ? "Extra crate stock or type has changed. Review the crate list again."
    : Number(draft.oldDebtPaid)!==0
      ? "Record the previous-debt payment separately from this carry crate."
    : depotDeposit.state!=="none" && !(combinedSelection && draft.paymentMode==="single" && expectedAgreement?.refundPolicy==="per-piece")
      ? "Review the refundable deposit for this carry crate or remove it."
    : draft.paymentMode==="single"
      ? !ordinaryCarry ? "Carry crates on single-payment sales are not available for this customer yet."
        : !hasLooseDrinks ? "The drinks are now whole crates. Review and remove the extra carry crates before saving." : null
      : !tenderPreview || tenderPreview.length<2 ||
        tenderPreview.some(leg=>leg.saleAmount<=0 || leg.oldDebtAmount!==0) || !total || Number(draft.paid)!==total
      ? "Use one payment method or split the full drinks amount. No change is recorded."
    : null;
  const basePaymentIssue = paymentReviewIssue({
    saleTotal: total,
    paymentInputError: cashChange ? "" : paymentInputError,
    oldDebtInputError,
    oldDebtAmount,
    oldDebtPaid: draft.oldDebtPaid,
    debtChecking,
    debtErrorMessage,
    breakdown: paymentBreakdown,
    paymentMethod: draft.paymentMode === "multi" ? "cash" : draft.paymentMethod,
    salePaid: reviewSalePaid,
    paymentMode: draft.paymentMode === "multi" ? "single" : draft.paymentMode,
    splitCash: draft.splitCash,
    splitTransfer: draft.splitTransfer,
    splitCashToSale: draft.splitCashToSale,
    splitEnabled,
    splitEntryIssue: splitEntry?.issue || (splitEntryNeedsSync
      ? "Use the received Cash + Transfer amount to update this unfinished sale." : null),
  });
  const cratePaymentIssue = issuedCrateReviewIssue({
    available:Boolean(runtime.issuedCrates?.length) && draft.paymentMode==="multi",
    requiredForRehearsal:runtime.requireIssuedCrateForRehearsal===true,
    selected:(showLegacyIssuedCrate && Boolean(selectedExtraCrate)) || draft.issuedCrate!==undefined,
    complete:Boolean(owesThisSale&&issuedChange),
  });
  const looseRateCombinationIssue=hasSeparateLooseRate && (draft.extraEmpties!==undefined || draft.issuedCrate!==undefined || (showLegacyIssuedCrate && Boolean(selectedExtraCrate))) ? "This sale cannot combine separate loose-bottle prices with those extra empty returns or crate-and-change choices. Keep the actual choices and review the drinks or record the extra return separately." : null;
  const paymentIssue = (looseRateCombinationIssue ? {message:looseRateCombinationIssue,target:"sale-method" as const} : null) ?? extraEmptiesCombinationIssue ?? (bareCrateIssue ? { message:bareCrateIssue, target:"sale-bare-crates" as const } : null) ?? cratePaymentIssue ?? debtAllocationIssue ?? (draft.paymentMode === "multi"
    ? !multiEnabled
      ? { message: "Multiple payment methods are temporarily unavailable. Pause this sale until they return.", target: "sale-method" as const }
      : multiEntry?.issue
        ? { message: multiEntry.issue, target: "sale-split-payment" as const }
        : multiEntryNeedsSync
          ? { message: "Check the money received before continuing.", target: "sale-split-payment" as const }
          : basePaymentIssue
    : basePaymentIssue);
  const navigationBusy = pending || reviewBusy;
  const reviewKey = saleSaveConfirmationKey(draft, oldDebtAmount, reviewTotal);
  const depositConfirmationKey=depotDeposit.state==="ready"&&depotDepositMethod&&!combinedAgreementMissing
    ? JSON.stringify([reviewKey,activeId,depotDeposit.amount,depotDeposit.revision,depotDepositMethod,expectedAgreement]):null;
  const confirmedDeposit=depotDeposit.state==="ready"&&depotDepositMethod&&depositConfirmationKey!==null&&checkedDepotDeposit===depositConfirmationKey
    ? {amount:depotDeposit.amount,revision:depotDeposit.revision,method:depotDepositMethod,
      ...(expectedAgreement?{agreement:expectedAgreement}:{}),
      ...(optionalDeposit.status==="optional"?{intent:"one-off" as const}:{})}:undefined;
  const saveConfirmationKey=scope.kind==="depot"?JSON.stringify([reviewKey,depositConfirmationKey,Boolean(confirmedDeposit)]):reviewKey;
  const finalSaveConfirmed = confirmedSaveKey === saveConfirmationKey;
  // Keep the first-step button mounted at the same location: repeated taps
  // activate Check again, never the distinct final Save action.
  const savePromptRef = useRef<HTMLParagraphElement>(null);
  // Move keyboard focus to non-actionable guidance; Tab then reaches final Save.
  // Never autofocus the financial write button or reuse the initial tap target.
  useEffect(() => {
    if (finalSaveConfirmed && !saveUncertain) savePromptRef.current?.focus();
  }, [finalSaveConfirmed, saveUncertain]);
  // "Check Sale" must remain usable even when catalogue refresh is offline:
  // an uncertain save can only be resolved by the original request ID.
  const reviewSaveBlocker = saleSaveBlocker({
    pending,
    saveUncertain,
    ready,
    hasBusinessDate: Boolean(draft.businessDate),
    reviewedTotalAvailable: reviewTotal !== undefined,
    emptiesValid: Boolean(emptiesReview && !emptiesNeedConfirmation &&
      !hasUnresolvedExtraEmpties(emptiesReview, draft.extraEmpties)),
    paidWithinTotal: reviewTotal !== undefined && Number(draft.paid) <= reviewTotal,
    paymentValid: Boolean(paymentBreakdown && !debtAllocationIssue && !debtChecking && !oldDebtInputError &&
      (draft.paymentMode !== "split" || (splitEnabled && splitLegsPreview)) &&
      (draft.paymentMode !== "multi" || (multiEnabled && multiLegsPreview)) &&
      (paymentBreakdown.collectNow === 0 || draft.paymentMode !== "single" ||
        ["cash", "transfer", "pos"].includes(draft.paymentMethod))),
  });
  const walkInBlocked = walkIn && !saveUncertain && (reviewTotal === undefined || reviewTotal <= 0 ||
    Number(draft.paid) !== reviewTotal || Number(draft.oldDebtPaid) !== 0 || draft.paymentMode !== "single" ||
    Boolean(emptiesReview?.hasShortage || emptiesReview?.decisions.length));
  const reviewSaveBlocked = runtime.readOnly || reviewSaveBlocker !== null || walkInBlocked || (!saveUncertain && (pricingIssue !== null || bareCrateIssue !== null || extraEmptiesCombinationIssue !== null || looseRateCombinationIssue !== null || combinedAgreementMissing)) ||
    (!saveUncertain && scope.kind==="depot" && (oneOffPaymentBlocked || collectTotal===null || depotDeposit.state==="blocked" ||
      (depotDeposit.state==="ready"&&!confirmedDeposit)));
  const reviewSaveGuidance = {
    catalogue: "Check current prices and stock before saving.",
    date: "Choose a sale date before saving.",
    drinks: "Check the drinks and total before saving.",
    empties: "Check the empty crates and bottles before saving.",
    paid_total: "The amount paid for today’s sale can’t be more than the sale total.",
    payment: oldDebtInputError || paymentIssue?.message ||
      (debtChecking ? "Wait for the previous balance to be checked." : "Check the amount received and the payment method."),
  };
  const progressStep =
    step === "customer"
      ? 0
      : step === "drinks" || step === "quantity"
        ? 1
        : step === "empties"
          ? 2
          : step === "payment"
            ? 3
            : 4;
  const visibleProducts = catalog.products.filter((p) =>
    (p.name + " " + (p.size ?? "")).toLowerCase().includes(draft.productQuery.trim().toLowerCase()),
  );
  function linePriceLabel(p: SaleProduct, q: SaleQuantity, mode?: "retail" | "wholesale", loosePriceMode?: "retail") {
    try {
      if (!mode || saleLinePricingIssue(priceContract,mode,q,loosePriceMode)) return "Confirm selling mode";
      return (roundPerLine ? formatWholeNaira : formatNaira)((exactPricing && mode ? exactQuantityPreview(p,q,mode,exactPriceVersion,loosePriceMode) : priceQuantity(p,q)).lineTotal);
    } catch {
      return "Check price or stock";
    }
  }
  const compactSaleStep = step !== "customer";
  const progressLabels = ["Customer", "Drinks", "Empties", "Payment", "Review"] as const;
  const backStep = step === "drinks" ? "customer" :
    step === "quantity" || step === "empties" ? "drinks" :
    step === "payment" ? (emptiesReview && hasNoExpectedSaleEmpties(emptiesReview) ? "drinks" : "empties") :
    step === "review" ? "payment" : null;
  const namedCustomers = catalog.customers.filter((c) => c.id !== WALK_IN);
  const matchedCustomers = namedCustomers.filter((c) => matchesSaleCustomer(c, customerQuery));
  const offerWalkIn = scope.kind === "depot" && catalog.customers.some(c => c.id === WALK_IN);
  const canAddFromCheckout = scope.kind === "shop" || !runtime.readOnly;
  const customerEditorOpen = step === "customer" && !!newCustomer && !newCustomer.closing && canAddFromCheckout;
  // Keep the form mounted for the slide-out, but remove it from focus and
  // prevent submission as soon as the owner closes it.
  const closingCustomerId = newCustomer?.closing ? newCustomer.id : null;
  useEffect(() => {
    if (!closingCustomerId) return;
    const timer = window.setTimeout(() => {
      setNewCustomer(current => current?.id === closingCustomerId && current.closing ? null : current);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [closingCustomerId]);
  const [customerEditorBusy, setCustomerEditorBusy] = useState(false);
  function chooseSaleCustomer(customerId: string) {
    if (draft.customerId && draft.customerId !== customerId && hasCustomerBoundSaleWork(draft)) {
      setRequestedCustomerId(customerId);
      return;
    }
    update(changeSaleCustomer(draft, customerId));
  }
  function beginNewCustomer() {
    if (customerEditorOpen) {
      if (!customerEditorBusy) {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setNewCustomer(null);
        else setNewCustomer(current => current ? {...current, closing:true} : current);
      }
      return;
    }
    setCancelDraftId(null);
    setRequestedCustomerId(null);
    if (draft.customerId && hasCustomerBoundSaleWork(draft)) setConfirmNewCustomer(true);
    else setNewCustomer({ id: crypto.randomUUID(), draftId: sales.state.active?.id ?? null });
  }
  useEffect(() => {
    const previous = previousStep.current;
    // Rehydrating a locally saved draft switches the initial empty "customer"
    // snapshot to its restored step. That is NOT user navigation and should
    // not focus/draw a green rectangle around the heading after refresh.
    if (shouldFocusSaleStep(previous, { step, activeId })) {
      stepHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    previousStep.current = { step, activeId };
  }, [step, activeId]);
  if (recoveredReceipt)
    return (
      <section className="space-y-4 rounded-2xl border border-emerald-200 bg-white p-5">
        <h1 className="text-2xl font-bold text-stone-950">{recoveredReceipt.newlySaved?"Sale recorded":"Sale already recorded"}</h1>
        <p className="text-stone-700">{recoveredReceipt.newlySaved?"Open the saved receipt.":"No second sale was recorded. Open the original receipt."}</p>
        {recoveredReceipt.confirmedCrateAndChange && <dl aria-label="Confirmed on this sale" className="space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt>Change we still owe</dt><dd>{formatNaira(recoveredReceipt.confirmedCrateAndChange.changeOwed)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Empty crate taken</dt><dd>1 × {recoveredReceipt.confirmedCrateAndChange.pocketCount}-pocket</dd></div>
        </dl>}
        <Link className="primary flex min-h-11 w-full" href={links.receipt(recoveredReceipt.saleId)}>{recoveredReceipt.newlySaved?"View receipt":"View original receipt"}</Link>
        {recoveredReceipt.customerId && <Link className="secondary flex min-h-11 w-full" href={links.customer(recoveredReceipt.customerId)}>View customer</Link>}
        <button className="secondary min-h-11 w-full" type="button" onClick={()=>setRecoveredReceipt(null)}>Back to checkout</button>
      </section>
    );
  if (saved)
    return (
      <div className="space-y-5">
        <section aria-labelledby="sale-success-title" className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm sm:p-8">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-800">
            <SaleIcon name="check" className="h-8 w-8" />
          </div>
          <p className="mt-5 text-sm font-bold uppercase tracking-wide text-emerald-800">Sale complete</p>
          <h1 id="sale-success-title" className="mt-1 text-3xl font-bold text-stone-950">Sale recorded</h1>
          <p className="mt-2 text-stone-600">
            {saved.name}’s sale is saved. Stock and any payment toward earlier debt have been updated.
          </p>
          <dl className="mt-6 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-stone-50 px-4">
            <div className="flex items-center justify-between gap-3 py-4">
              <dt className="text-stone-600">Sale total</dt>
              <dd className="text-xl font-bold tabular-nums">{formatNaira(saved.total)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-4">
              <dt className="text-stone-600">Paid toward today&apos;s sale</dt>
              <dd className="font-bold tabular-nums">{formatNaira(saved.paid)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-4">
              <dt className="font-semibold">Today’s sale still unpaid</dt>
              <dd className={"text-xl font-bold tabular-nums " + (saved.owing > 0 ? "text-amber-900" : "text-emerald-900")}>
                {saved.owing === 0 ? "Paid in full" : formatNaira(saved.owing)}
              </dd>
            </div>
          </dl>
          {saved.oldDebtPaid > 0 && (
            <p className="mt-4 text-sm font-semibold text-emerald-900">
              {formatNaira(saved.oldDebtPaid)} paid toward previous money owed. The customer receipt shows both payments together.
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 p-4">
            <span className="font-semibold text-emerald-950">Customer now owes in total</span>
            <strong className="text-xl font-bold tabular-nums text-emerald-950">{formatNaira(saved.balanceAfter)}</strong>
          </div>
        </section>
        <button type="button" className="primary flex w-full gap-2" onClick={() => { setSaved(null); setNotice(""); }}>
          <SaleIcon name="plus" /> Record another sale
        </button>
        <a className="secondary flex w-full gap-2" href={links.receipt(saved.id)}>
          <SaleIcon name="receipt" /> View & share customer receipt
        </a>
        {saved.oldDebtReceiptRequestId && links.paymentReceipt && (
          <details className="rounded-lg border border-stone-200 px-4 py-3 text-sm">
            <summary className="cursor-pointer font-semibold text-stone-700">
              Separate old-debt payment record
            </summary>
            <p className="mt-2 text-stone-600">This accounting receipt records the old-debt payment separately from today&apos;s sale.</p>
            <a className="secondary mt-3 flex w-full gap-2" href={links.paymentReceipt(saved.oldDebtReceiptRequestId)}>
              <SaleIcon name="receipt" /> View old-debt payment record
            </a>
          </details>
        )}
        {saved.customer && saved.customer !== WALK_IN && <a className="secondary flex w-full gap-2" href={links.customer(saved.customer)}>
          <SaleIcon name="user" /> View customer
        </a>}
        <details className="text-sm text-stone-600">
          <summary className="cursor-pointer py-2">Sale reference</summary>
          <p className="break-all">{saved.id}</p>
        </details>
      </div>
    );
  if (sessionExpired)
    return (
      <div className="space-y-5">
        <h1>Record Sale</h1>
        <SaleFeedback title="Sign in to continue" tone="warning">
          <p>{saleSessionExpiredMessage}</p>
          <p>Your unfinished sale is kept on this device.</p>
        </SaleFeedback>
        <Link
          href={links.signIn}
          className="primary block w-full text-center"
        >
          Sign in again
        </Link>
      </div>
    );

  function closePausedSales() {
    setShowPausedSales(false);
    if (initiallyShowPaused) {
      const next = new URL(window.location.href);
      if (next.searchParams.get("paused") === "1") {
        next.searchParams.delete("paused");
        window.history.replaceState(null, "", next.pathname + next.search + next.hash);
      }
    }
  }

  if (scope.kind === "depot" && !runtime.readOnly && !saveUncertain && showPausedSales) {
    return <PausedSales ownerId={ownerId} initialCatalog={catalog} inline={{
      scope,
      priceVersion: pricingVersion,
      refresh: refreshSaleCatalog,
      signInHref: links.signIn,
      onBack: closePausedSales,
      onResume: fresh => {
        setCatalog(fresh);
        setCustomerQuery("");
        setMessage("");
        setNotice("");
        closePausedSales();
      },
    }}/>;
  }

  const saveOrCheckControl = !runtime.readOnly && (
    <button
                type="button"
                className="primary w-full"
                disabled={reviewSaveBlocked}
              onClick={() => {
                startTransition(async () => {
                  const activeDraftId = sales.state.active?.id;
                  if (runtime.readOnly || !activeDraftId || reviewSaveBlocked) return;

                  const requestId =
                    await sales.ensureRequestId(activeDraftId);
                  if (!requestId) {
                    setMessage(
                      sales.error ||
                        "Could not prepare this sale for saving. Your sale is still here.",
                    );
                    return;
                  }

                  // Persist uncertainty before the request leaves the device.
                  // If the tab closes or the response is lost, reopening the
                  // draft stays locked to this same request ID.
                  const carryProof=!saveUncertain && draft.bareCrates!==undefined && confirmedDeposit
                    ? readCarryDepositProof(confirmedDeposit):undefined;
                  if ((carryProof===null) || !(await sales.setSaveUncertain(requestId, true,carryProof))) {
                    setMessage(
                      "Could not prepare this sale for safe saving. Your sale is still here.",
                    );
                    return;
                  }

                  setMissingReceiptFor(null);
                  setConfirmCloseFor(null);
                  let response: Awaited<ReturnType<typeof recoverSale>>;
                  try {
                    // Never re-run a split financial write while its original
                    // outcome is uncertain, even if the feature flag is still on.
                    // Reconcile the saved request under its advisory lock.
                    response = saveUncertain
                      ? await recoverSale(requestId,draft)
                      : await saveSale(requestId,draft,{
                        ...(exactPricing?{exactPricing:true,exactPriceVersion}:{}),
                        ...(typeof oldDebtAmount==="number"?{previousBalance:oldDebtAmount}:{}),
                        ...(confirmedDeposit?{deposit:confirmedDeposit}:{}),
                      });
                  } catch {
                    setMessage(saleSaveUncertainMessage);
                    return;
                  }

                  if ("recovered" in response && response.recovered) {
                    // Only a fresh named depot save confirms the submitted customer.
                    // A recovered request may no longer match the local draft.
                    const customerId = scope.kind === "depot" && !saveUncertain && !walkIn &&
                      "newlySaved" in response.recovered && response.recovered.newlySaved &&
                      isUuid(draft.customerId) ? draft.customerId : undefined;
                    setRecoveredReceipt({ ...response.recovered, customerId });
                    // If the browser cannot clear local storage, the original
                    // receipt is still available; the request stays locked.
                    if (!(await sales.complete(requestId))) setMessage(sales.error || saleSaveUncertainMessage);
                    return;
                  }

                  if (response.error) {
                    if (response.code === "save_uncertain") {
                      if (saveUncertain && "canCloseMissingRequest" in response &&
                          response.canCloseMissingRequest === true) setMissingReceiptFor(requestId);
                      setMessage(response.error);
                      return;
                    }
                    if (response.code === "sale_not_saved") {
                      // The database fenced the original ID against late
                      // writes. Rotate the draft ID before unlocking it.
                      // Never unlock the old request, even if device storage
                      // cannot be updated right now.
                      if (!(await sales.restartAfterConfirmedNonSave(requestId))) {
                        setMessage(sales.error ||
                          "This sale was not saved, but the draft could not be unlocked. Keep it open and tap Check Sale again.");
                        return;
                      }
                      setConfirmedSaveKey(null);
                      setVerifiedId(null);
                      setMessage(response.error);
                      return;
                    }

                    // These responses are definitive: the sale did not commit.
                    await sales.setSaveUncertain(requestId, false);

                    if (response.code === "session_expired") {
                      setSessionExpired(true);
                      setMessage(saleSessionExpiredMessage);
                      return;
                    }

                    if (response.code === "empties_changed") {
                      // The server checked the latest product/empty setup before
                      // starting the sale transaction. Keep the unfinished sale,
                      // discard the old confirmation, and require fresh catalog
                      // details before the operator can confirm it again.
                      const moved = await sales.update({
                        step: "empties",
                        emptiesV2: { ...draft.emptiesV2, confirmedAllReturned: null },
                      });
                      if (!moved) {
                        setMessage(sales.error || "Could not update the sale on this device. Try again.");
                        return;
                      }
                      setVerifiedId(null);
                      setCheckAttempt((n) => n + 1);
                      setMessage(response.error);
                      return;
                    }

                    if (response.code === "customer_unavailable") {
                      try {
                        const refreshed = await refreshSaleCatalog();
                        if (!("error" in refreshed)) {
                          setCatalog(refreshed.catalog);
                          await sales.update({ step: "customer" });
                        } else if (refreshed.code === "session_expired") {
                          setSessionExpired(true);
                          setMessage(saleSessionExpiredMessage);
                          return;
                        }
                      } catch {
                        // The draft stays intact. The customer screen will
                        // refresh again when the sale is reopened.
                      }
                    }
                    setMessage(response.error ?? saleNetworkMessage);
                    return;
                  }

                  if ("result" in response && response.result) {
                    if (await sales.complete(requestId))
                      setSaved({
                        ...response.result,
                        name: customer?.name ?? "Customer",
                      });
                  }
                });
              }}
            >
              {pending
                ? saveUncertain
                  ? "Checking…"
                  : "Saving…"
                : saveUncertain
                  ? "Check Sale"
                  : finalSaveConfirmed
                    ? creditToday !== null ? "Confirm & save credit sale" : "Confirm & save sale"
                    : "Confirm sale details"}
              </button>
  );

  const closeMissingSaleControl = (
    saveUncertain && runtime.closeMissingSale && missingReceiptFor &&
                sales.state.active?.id === missingReceiptFor && (
                confirmCloseFor === missingReceiptFor ? <div className="mt-2 space-y-1" role="group" aria-label="Close unsaved attempt">
                  <p className="text-sm">If this sale already saved, you’ll get its receipt. Otherwise the old attempt will close and you can try again.</p>
                  <button type="button" className="secondary min-h-11 w-full"
                    disabled={pending} onClick={() => {
                      const close = runtime.closeMissingSale;
                      const id = missingReceiptFor;
                      if (!close || closingReceipt.current || pending ||
                          !sales.state.active?.saveUncertain || sales.state.active.id !== id) return;
                      closingReceipt.current = true;
                      setConfirmCloseFor(null);
                      setMissingReceiptFor(null);
                      startTransition(async () => {
                        try {
                          const result = await close(id,draft);
                          if ("recovered" in result && result.recovered) {
                            setRecoveredReceipt(result.recovered);
                            if (!await sales.complete(id)) setMessage(saleSaveUncertainMessage);
                          } else if ("code" in result && result.code === "sale_not_saved") {
                            if (!await sales.restartAfterConfirmedNonSave(id)) {
                              setMessage("The old attempt was closed, but this device couldn’t unlock the sale. Tap Check Sale again.");
                              return;
                            }
                            setConfirmedSaveKey(null);
                            setVerifiedId(null);
                            setMessage("This sale wasn’t saved. Review it and try again. If you already took payment, don’t collect it twice.");
                          } else {
                            setMessage(result.error || saleSaveUncertainMessage);
                          }
                        } catch {
                          setMessage(saleSaveUncertainMessage);
                        } finally {
                          closingReceipt.current = false;
                        }
                      });
                    }}>Confirm close if not saved</button>
                  <button type="button" className="depot-flow-control min-h-11 w-full"
                    disabled={pending} onClick={() => setConfirmCloseFor(null)}>Keep checking</button>
                </div> : <button type="button" className="depot-flow-control mt-1 min-h-11 w-full"
                  disabled={pending} onClick={() => setConfirmCloseFor(missingReceiptFor)}>Close if not saved</button>
              )
  );

  const pausedSaleShortcut = scope.kind === "depot" && !runtime.readOnly && sales.state.paused.length > 0 && (
    <button type="button"
      className="secondary flex w-full !justify-between gap-2 text-sm"
      disabled={navigationBusy || saveUncertain || customerEditorOpen}
      onClick={() => { setNotice(""); setShowPausedSales(true); }}>
      <span className="flex items-center gap-2">
        <SaleIcon name="pause" className="size-4 text-emerald-800"/>
        Paused sales <span className="rounded-md bg-[var(--surface-soft)] px-1.5 tabular-nums">{sales.state.paused.length}</span>
      </span>
      <SaleIcon name="arrow" className="size-4 text-emerald-800"/>
    </button>
  );

  return (
    <>
      {!ready && !sessionExpired && !saveUncertain && (
        <div className="mb-3">
          {checkError ? <SaleFeedback title="Couldn’t check prices and stock" tone="warning">
            <p>{checkError}</p>
            <button type="button" className="secondary mt-2 min-h-11 w-full" onClick={() => setCheckAttempt((n) => n + 1)}>
              Check prices and stock again
            </button>
          </SaleFeedback> : <SaleFeedback title="Checking prices and stock…" tone="status">
            <p>You can keep preparing the sale.</p>
          </SaleFeedback>}
        </div>
      )}
      <fieldset
        disabled={!checkoutClientReady || shouldDisableSaleDraftControls(step, pending, reviewBusy)}
        aria-busy={!checkoutClientReady || reviewBusy || pending}
        aria-label="Sale draft"
        data-sale-draft
        className={(step === "drinks" || step === "payment" || step === "review" ? "w-full min-w-0 " : "") + "space-y-3 pb-[calc(1rem_+_var(--customer-keyboard-space,0px))]"}
      >
        <header className={compactSaleStep ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 border-b border-[var(--rule)] pb-2 sm:block sm:space-y-2" : "space-y-3 border-b border-stone-200 pb-3"}>
          <div className={"flex min-w-0 items-center justify-between gap-2 " + (compactSaleStep ? "col-start-2 row-start-1" : "")}>
            <p className={"shrink-0 text-xs font-bold tracking-wide text-emerald-800 " + (compactSaleStep ? "hidden sm:block" : "uppercase")}>
              <span className="sr-only">Step </span>{progressStep + 1} of {progressLabels.length}
            </p>
            {saleHasWork && (
              <div role="group" aria-label="Unfinished sale actions" className={"flex shrink-0 " + (compactSaleStep ? "gap-1 sm:gap-2" : "gap-2")}>
                <button
                  type="button"
                  className={(compactSaleStep ? "px-2 sm:px-3 " : "px-3 ") + "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-sm font-semibold text-emerald-950 hover:border-emerald-700 hover:bg-emerald-100"}
                  disabled={saveUncertain || navigationBusy || customerEditorOpen}
                  title="Pause this unfinished sale on this device"
                  onClick={() => {
                    setCancelDraftId(null);
                    startTransition(async () => {
                      if (await sales.park()) {
                        setCustomerQuery("");
                        setMessage("");
                        setNotice("Sale paused on this device. Open Paused sales to continue later.");
                      }
                    });
                  }}
                >
                  <SaleIcon name="pause" className={"h-4 w-4 shrink-0 " + (compactSaleStep ? "hidden min-[360px]:block" : "")} /> Pause
                </button>
                <button
                  ref={cancelSaleButton}
                  type="button"
                  className={(compactSaleStep ? "px-2 sm:px-3 " : "px-3 ") + "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white text-sm font-semibold text-stone-800 hover:border-red-300 hover:bg-red-50"}
                  disabled={saveUncertain || navigationBusy || customerEditorOpen}
                  title="Cancel and discard this unfinished sale"
                  aria-expanded={confirmCancel}
                  aria-controls="cancel-sale-panel"
                  onClick={() => setCancelDraftId(sales.state.active?.id ?? null)}
                >
                  <SaleIcon name="trash" className={"h-4 w-4 shrink-0 text-red-700 " + (compactSaleStep ? "hidden min-[360px]:block" : "")} /> Cancel
                </button>
              </div>
            )}
          </div>
          {step === "customer" ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
              <h1 ref={stepHeading} tabIndex={-1} className="outline-none">Who is buying?</h1>
              <SalePriceCheck products={catalog.products} />
            </div>
          ) : <h1 ref={stepHeading} tabIndex={-1} className="col-start-1 row-start-1 text-3xl! font-bold tracking-tight text-emerald-950 outline-none">
            {step === "drinks" ? (browsingMode ? "Pick drinks" : "Choose sale type") : step === "quantity" ? "Quantity" : step === "empties" ? "Empties" : step === "payment" ? "Payment" : "Review"}
          </h1>}
          {step === "customer" && (
            <p className={scope.kind === "depot" ? "hidden text-sm leading-5 text-stone-600 sm:block" : "text-sm leading-5 text-stone-600"}>
              Find the customer to begin.
            </p>
          )}
          <nav aria-label="Sale progress" className={compactSaleStep ? "col-span-2 row-start-2 flex items-center gap-3 sm:block" : undefined}>
            <ol className="grid flex-1 grid-cols-5 gap-1.5 sm:gap-2">
              {progressLabels.map((label, index) => (
                <li key={label} aria-current={index === progressStep ? "step" : undefined} className="min-w-0">
                  <span aria-hidden="true" className={"block h-1.5 rounded-full " + (index < progressStep ? "bg-emerald-800" : index === progressStep ? "bg-emerald-600" : "bg-stone-200")} />
                  <span className="sr-only">{label}{index === progressStep ? ", current step" : index < progressStep ? ", completed" : ""}</span>
                </li>
              ))}
            </ol>
            {compactSaleStep && (
              <span className="shrink-0 text-xs font-semibold tabular-nums text-emerald-800 sm:hidden">
                <span className="sr-only">Step </span>{progressStep + 1} of {progressLabels.length}
              </span>
            )}
          </nav>
        </header>
        {customer && step !== "customer" && (
          <section aria-label="Current customer" className="flex min-w-0 items-center gap-2 border-b border-[var(--rule)] px-0.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-900">
              <SaleIcon name="user" className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="sr-only">Customer</span>
              <strong className="block truncate text-sm text-stone-950 sm:text-base" title={customer.name}>{customer.name}</strong>
            </div>
            <button type="button" className="depot-flow-control shrink-0" onClick={() => update({ step: "customer" })}>
              <SaleIcon name="edit" className="h-4 w-4" /> Change
            </button>
          </section>
        )}
        {saveUncertain && saleHasWork && (
          <section aria-label="Check interrupted sale" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
            {pending ? <p role="status" className="text-sm font-semibold">Waiting for sale status…</p> :
              <div role="alert" className="space-y-1 text-sm">
                <p className="font-bold">Sale status not confirmed</p>
                <p>DepotFlow couldn’t confirm if this sale saved. Don’t record it again or collect payment twice.</p>
                {visibleMessage && visibleMessage !== saleSaveUncertainMessage && <p>{visibleMessage}</p>}
                {sales.error && sales.error !== visibleMessage && <p>{sales.error}</p>}
              </div>}
            {step === "review" && <>
              {saveOrCheckControl}
              {closeMissingSaleControl}
            </>}
          </section>
        )}
        {confirmCancel && !saveUncertain && (
              <div id="cancel-sale-panel" role="group" aria-labelledby="cancel-sale-question" className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3">
                <h3 id="cancel-sale-question" className="text-sm font-bold">Discard this sale?</h3>
                <p className="mt-1 text-sm leading-5 text-[var(--review-muted)]">
                  This sale won’t be saved. Stock won’t change.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button
                    ref={keepSaleButton}
                    type="button"
                    className="secondary w-full !min-h-11 !px-2 !py-1.5 text-sm"
                    disabled={navigationBusy}
                    onClick={() => {
                      setCancelDraftId(null);
                      cancelSaleButton.current?.focus();
                    }}
                  >
                    Keep sale
                  </button>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center justify-center rounded-lg bg-red-800 px-2 py-1.5 text-sm font-semibold text-white hover:bg-red-900"
                    disabled={navigationBusy}
                    onClick={() => {
                      const id = cancelDraftId;
                      if (!id || id !== sales.state.active?.id) return;
                      startTransition(async () => {
                        if (await sales.cancel(id)) {
                          setCustomerQuery("");
                          setMessage("");
                          setCancelDraftId(null);
                          setNotice("Unfinished sale cancelled. No stock or payment was changed.");
                        }
                      });
                    }}
                  >
                    Discard sale
                  </button>
                </div>
              </div>
            )}
        {scope.kind==="shop" && step === "customer" && <PausedSalesLink ownerId={ownerId} prominent />}
        {(step !== "drinks" || browsingMode) && pausedSaleShortcut}
        {notice && (
          <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-3 top-3 z-50 mx-auto flex max-w-lg items-start gap-3 rounded-xl bg-emerald-950 px-4 py-3 text-sm font-semibold text-white shadow-xl sm:top-5">
            <SaleIcon name="check" className="h-5 w-5 shrink-0" />
            <p className="min-w-0 flex-1 leading-5">{notice}</p>
            <button type="button" className="pointer-events-auto min-h-11 shrink-0 rounded-md px-2 font-semibold text-white hover:bg-white/10" onClick={() => setNotice("")}>
              Dismiss
            </button>
          </div>
        )}
        {!saveUncertain && sales.error && sales.error !== visibleMessage && (
          <SaleFeedback title="Couldn’t update this sale on this device"><p>{sales.error}</p></SaleFeedback>
        )}
        {!saveUncertain && draftReview().warnings.length > 0 && (
          <SaleFeedback title="Check the items in this sale" tone="warning">
            {draftReview().warnings.map((warning, index) => <p key={index}>{warning}</p>)}
          </SaleFeedback>
        )}
        {!saveUncertain && visibleMessage && step !== "payment" && step !== "review" && !isSaleReviewProgressMessage(visibleMessage) && (
          <SaleFeedback title="Check this step"><p>{visibleMessage}</p></SaleFeedback>
        )}
        {step === "customer" && (
          <section aria-labelledby="sale-customer-heading" className="space-y-3 sm:space-y-4">
            {offerWalkIn && <SaleWalkInButton disabled={customerEditorOpen} onChoose={() => chooseSaleCustomer(WALK_IN)}/>}
            <div className={scope.kind === "depot" ? "sr-only sm:not-sr-only" : ""}>
              <h2 id="sale-customer-heading" className="text-xl font-bold text-stone-950">Find a customer</h2>
              <p className="mt-1 text-sm leading-6 text-stone-600">Select a customer to continue with their sale.</p>
            </div>
            <SaleCustomerSearch query={customerQuery} onSearch={setCustomerQuery}/>
            {canAddFromCheckout && (
              <div className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] focus-within:border-emerald-600/45">
                <SaleAddCustomerToggle open={customerEditorOpen} busy={customerEditorOpen && customerEditorBusy}
                  onToggle={beginNewCustomer}/>
                <section id="sale-add-customer" aria-label="Add customer" inert={!customerEditorOpen}
                  className={"grid transition-[grid-template-rows] duration-[180ms] ease-out motion-reduce:transition-none " +
                    (customerEditorOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                  <div className="min-h-0 overflow-clip px-3 sm:px-4">
                    {newCustomer && (customerEditorOpen || newCustomer.closing) && <div className="pt-1.5">
                      {scope.kind === "depot" ? (
                        <SetupNewCustomerForm key={newCustomer.id} businessId={scope.businessId} requestId={newCustomer.id} phoneOptional
                          knownCustomers={namedCustomers}
                          onCheckoutBusyChange={setCustomerEditorBusy}
                          onCheckoutPick={async (id) => {
                            const response = await refreshSaleCatalog();
                            if ("error" in response || !response.catalog.customers.some(customer => customer.id === id))
                              throw new Error("Customer could not be loaded.");
                            if (!(await sales.selectCustomer(newCustomer.draftId, id)))
                              throw new Error("Could not select customer.");
                            setCatalog(response.catalog);
                            setCustomerQuery("");
                            setMessage("");
                            setCustomerEditorBusy(false);
                            setNewCustomer(null);
                          }}
                        />
                      ) : (
                        <CustomerForm
                          key={newCustomer.id}
                          id={newCustomer.id}
                          initialValues={emptyCustomer}
                          knownCustomers={namedCustomers}
                          onCheckoutBusyChange={setCustomerEditorBusy}
                          onCreated={async (id) => {
                            const response = await refreshSaleCatalog();
                            if ("error" in response) {
                              if (response.code === "session_expired") {
                                setSessionExpired(true);
                                throw new Error(saleSessionExpiredMessage);
                              }
                              throw new Error(response.error ?? saleNetworkMessage);
                            }
                            const fresh = response.catalog;
                            if (!fresh.customers.some((customer) => customer.id === id))
                              throw new Error("Customer could not be loaded.");
                            if (!(await sales.selectCustomer(newCustomer.draftId, id)))
                              throw new Error("Could not select customer.");
                            setCatalog(fresh);
                            setCustomerQuery("");
                            setMessage("");
                            setCustomerEditorBusy(false);
                            setNewCustomer(null);
                          }}
                        />
                      )}
                    </div>}
                  </div>
                </section>
              </div>
            )}
            {/* Keep the list in place while preventing the draft's buyer from
                changing underneath an in-flight customer save. */}
            <div inert={customerEditorOpen} className="space-y-3 sm:space-y-4">
              {!customerEditorOpen && canAddFromCheckout && confirmNewCustomer && (
                <div role="group" aria-label="Confirm creating a new customer for this sale" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="font-bold text-amber-950">Create a different customer for this sale?</p>
                  <p className="mt-1 text-sm text-amber-950">Your drinks will stay, but payments and empty-return choices for the current customer will be cleared after the new customer is created.</p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" className="secondary min-h-11" onClick={() => setConfirmNewCustomer(false)}>Keep customer</button>
                    <button type="button" className="primary min-h-11" onClick={() => {
                      setConfirmNewCustomer(false);
                      setNewCustomer({ id: crypto.randomUUID(), draftId: sales.state.active?.id ?? null });
                    }}>Continue</button>
                  </div>
                </div>
              )}
              {!namedCustomers.length && (
                <div className="rounded-xl border border-dashed border-stone-300 bg-white p-5">
                  <p className="font-bold">No customers yet</p>
                  <p className="mt-1 text-sm text-stone-600">{offerWalkIn ? "You can still continue as a walk-in." : "Add a customer to start recording sales."}</p>
                </div>
              )}
              {requestedCustomerId && requestedCustomerId !== draft.customerId && (
                <div role="group" aria-label="Confirm changing customer" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="font-bold text-amber-950">
                    Change this sale to {catalog.customers.find((c) => c.id === requestedCustomerId)?.name ?? "another customer"}?
                  </p>
                  <p className="mt-1 text-sm text-amber-950">The drinks will stay. The amounts paid and empty-return choices will be cleared so they cannot be put on the wrong customer&apos;s account.</p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" className="secondary min-h-11" onClick={() => setRequestedCustomerId(null)}>Keep customer</button>
                    <button type="button" className="primary min-h-11" onClick={() => {
                      update(changeSaleCustomer(draft, requestedCustomerId));
                    }}>Yes, change customer</button>
                  </div>
                </div>
              )}
              <ul className="grid gap-2" aria-label="Choose a customer">
                {matchedCustomers.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={draft.customerId === c.id
                        ? "flex min-h-20 w-full items-center gap-3 rounded-xl border-2 border-emerald-700 bg-emerald-50 px-4 py-3 text-left"
                        : "flex min-h-20 w-full items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-left hover:border-emerald-500 hover:bg-emerald-50"}
                      aria-pressed={draft.customerId === c.id}
                      onClick={() => chooseSaleCustomer(c.id)}
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-stone-100 text-stone-700">
                        <SaleIcon name="user" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-bold text-stone-950">{c.name}</span>
                        <span className="block text-sm text-stone-600">{c.phone || "No phone number"}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-bold text-emerald-800">
                        {draft.customerId === c.id
                          ? <><SaleIcon name="check" className="h-4 w-4" /> Selected</>
                          : <>Choose <SaleIcon name="arrow" className="h-4 w-4" /></>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {namedCustomers.length > 0 && !matchedCustomers.length && (
                <div className="rounded-xl border border-stone-200 bg-white p-4">
                  <p className="font-semibold">No matching customers</p>
                  <p className="mt-1 text-sm text-stone-600">Try a different name or phone number.</p>
                  <button type="button" className="secondary mt-3" onClick={() => setCustomerQuery("")}>Clear search</button>
                </div>
              )}
            </div>
          </section>
        )}
        {step === "drinks" && (
          <div className="space-y-2">
              {latestSaleLine && (
                <details open={!browsingMode ? true : undefined} className="group overflow-hidden rounded-xl border border-emerald-700/35 bg-[var(--surface)]">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 marker:hidden [&::-webkit-details-marker]:hidden">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-900">
                      <SaleIcon name="receipt" className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block text-sm leading-tight text-emerald-950">This sale</strong>
                      <span className="flex items-center gap-1 text-xs leading-tight text-stone-600">
                        <span className="min-w-0 truncate">{latestSaleDrink?.name ?? "Unavailable drink"}</span>
                        <span className="shrink-0">·</span>
                        <span className="min-w-0 truncate">{salePriceUnitLabel(latestSaleLine.quantity)}</span>
                      </span>
                    </span>
                    {draft.lines.length > 1 && <span className="shrink-0 rounded-full bg-[var(--surface-soft)] px-2 py-0.5 text-xs font-bold tabular-nums text-emerald-950">+{draft.lines.length - 1}<span className="sr-only"> more drinks</span></span>}
                    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0 text-emerald-900 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m4 6 4 4 4-4" />
                    </svg>
                  </summary>
                <ul className="divide-y divide-[var(--rule)] border-t border-[var(--rule)] px-2.5">
                  {draft.lines.map((line) => {
                    const item = catalog.products.find((p) => p.id === line.productId);
                    const removeOpen = removeLineId === line.productId;
                    const mode = confirmedSaleLineMode(line);
                    const modeLabel = line.loosePriceMode === "retail" ? "Wholesale crates + retail bottles" : mode === "wholesale" ? "Wholesale" : mode === "retail" ? "Retail" : "Confirm pricing";
                    const drinkDetails = (
                      <>
                        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-[var(--surface-soft)]">
                          {item ? <SaleDrinkImage product={item} /> : <SaleIcon name="receipt" className="size-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block break-words text-sm leading-tight text-stone-950">
                            {item?.name ?? "Unavailable drink"} {item?.size}
                          </strong>
                          <span className="mt-0.5 block text-xs leading-tight text-stone-600">{salePriceUnitLabel(line.quantity)} · {modeLabel}</span>
                        </span>
                        <strong className="max-w-[38%] shrink-0 break-words text-right text-sm leading-tight tabular-nums text-stone-950">
                          {item ? linePriceLabel(item, line.quantity, confirmedSaleLineMode(line), line.loosePriceMode) : "Check drink"}
                        </strong>
                      </>
                    );
                    return (
                      <li key={line.productId} className="min-w-0 py-1">
                        <div className="flex min-w-0 items-center gap-1">
                          {item ? (
                            <button type="button" aria-label={`Change quantity for ${[item.name, item.size].filter(Boolean).join(" ")}: ${salePriceUnitLabel(line.quantity)}, ${modeLabel}, ${linePriceLabel(item, line.quantity, mode, line.loosePriceMode)}`}
                              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-[var(--surface-soft)]"
                              onClick={() => edit(item)}>
                              {drinkDetails}
                              <SaleIcon name="edit" className="size-4 shrink-0 text-emerald-800" />
                            </button>
                          ) : <div className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-1.5 py-1">{drinkDetails}</div>}
                          <button type="button" aria-label={`Remove ${item ? [item.name, item.size].filter(Boolean).join(" ") : "unavailable drink"}`} aria-expanded={removeOpen}
                            className="grid size-11 shrink-0 place-items-center rounded-lg text-red-800 hover:bg-red-50 aria-expanded:bg-red-50"
                            onClick={() => setRemoveLineId(removeOpen ? null : line.productId)}>
                            <SaleIcon name="trash" className="size-4" />
                          </button>
                        </div>
                        {removeOpen && (
                          <div role="group" aria-label="Confirm removing drink" className="mb-1 mt-1 rounded-lg border border-red-200 bg-red-50 p-3">
                            <p className="text-sm font-bold text-red-950">Remove {item?.name ?? "this drink"} from the sale?</p>
                            <div className="mt-2 grid grid-cols-2 gap-2">
                              <button type="button" className="secondary !min-h-11 !px-2 !py-1 text-sm" onClick={() => setRemoveLineId(null)}>Keep drink</button>
                              <button type="button" className="min-h-11 rounded-lg bg-red-800 px-2 text-sm font-bold text-white" onClick={() => {
                                setRemoveLineId(null);
                                update({ lines: removeSaleLine(draft.lines, line.productId) });
                              }}>Yes, remove</button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                </details>
              )}
            <section aria-label="Pricing for the next drink">
              {browsingMode && pricingIssue && draft.lines.length > 0 &&
                <p className="mb-1 text-sm font-medium text-amber-900">{pricingIssue}</p>}
              <div className={browsingMode
                ? "grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-soft)] p-1"
                : "grid grid-cols-2 gap-2"} role="group" aria-label="Pricing for the next drink">
                {(["wholesale", "retail"] as const).map((mode) => (
                  <button key={mode} type="button"
                    aria-pressed={browsingMode === mode}
                    className={browsingMode
                      ? "flex min-h-11 min-w-0 flex-wrap items-center justify-center gap-x-1.5 rounded-lg border px-1.5 py-1.5 text-sm " + (browsingMode === mode
                        ? "border-emerald-700 bg-emerald-50 text-emerald-950 dark:border-emerald-400 dark:bg-emerald-950 dark:text-emerald-100"
                        : "border-transparent text-foreground")
                      : "flex min-h-[4.75rem] min-w-0 items-center justify-between gap-1 rounded-xl border-2 border-[var(--rule)] bg-[var(--surface)] px-2.5 py-2 text-left text-foreground hover:border-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:border-emerald-400 dark:focus-visible:outline-emerald-400"}
                    onClick={() => update({ salePricingChoice: mode })}>
                    <span className={browsingMode ? "contents" : "min-w-0"}>
                      <span className="block font-bold">{mode === "retail" ? "Retail" : "Wholesale"}</span>
                      <span className="block text-xs opacity-80">{mode === "retail" ? "Bottles" : "Crates"}</span>
                    </span>
                    {!browsingMode && <SaleIcon name="arrow" className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" />}
                  </button>
                ))}
              </div>
              <p className="sr-only" role="status">
                {browsingMode ? `Showing ${browsingMode === "retail" ? "retail bottle" : "wholesale crate"} prices. Drinks already added keep their prices.` : "No pricing chosen."}
              </p>
            </section>
            {!browsingMode && pausedSaleShortcut}
            {browsingMode && <section aria-labelledby="sale-choose-drink">
              <div className="mb-2.5">
                <label id="sale-choose-drink" className="sr-only" htmlFor="sale-drink-search">
                  Find a drink
                </label>
                <div className="relative">
                  <SaleIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-stone-600" />
                  <input
                    ref={drinkSearch}
                    id="sale-drink-search"
                    type="search"
                    placeholder="Search drinks"
                    autoComplete="off"
                    maxLength={120}
                    className="h-10 min-h-0! rounded-xl! py-0! pr-12! pl-10! [appearance:none] [&::-webkit-search-cancel-button]:appearance-none"
                    value={draft.productQuery}
                    onChange={(e) => update({ productQuery: e.target.value })}
                  />
                  {draft.productQuery && (
                    <button
                      type="button"
                      aria-label="Clear drink search"
                      className="absolute right-0.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-stone-600 hover:bg-[var(--surface-soft)]"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        drinkSearch.current?.focus({ preventScroll: true });
                        update({ productQuery: "" });
                      }}
                    >
                      <SaleIcon name="close" className="size-4" />
                    </button>
                  )}
                </div>
                <p className="sr-only" role="status">
                  {visibleProducts.length} {visibleProducts.length === 1 ? "drink" : "drinks"} found
                </p>
              </div>
              <ul className="grid min-w-0 gap-2 sm:grid-cols-2" aria-label="Available drinks to choose">
                {visibleProducts.map((p) => {
                  const line = draft.lines.find((item) => item.productId === p.id);
                  const setupIssue = saleProductSetupIssue(p);
                  const cardMode = line ? confirmedSaleLineMode(line) : browsingMode;
                  const shownPrice = cardMode ? saleCardPrice(p, cardMode) : null;
                  const missingRetail = isBlockedRetailDrink(cardMode, p.bottle_price, setupIssue);
                  const canFlagBlockedRetail = Boolean(!line && p.available && missingRetail && runtime.rememberBlockedRetailPrice && !runtime.readOnly);
                  const selectable = Boolean(p.available) && !setupIssue && (Boolean(line) || !missingRetail && shownPrice?.available === true);
                  const [unitPrice, unit] = shownPrice?.available && !missingRetail ? shownPrice.primary.split(" / ") : [];
                  const amount = line ? linePriceLabel(p, line.quantity, confirmedSaleLineMode(line), line.loosePriceMode) : unitPrice;
                  const qtyInSale = line ? salePriceUnitLabel(line.quantity) : null;
                  return (
                    <li key={p.id} className="min-w-0">
                      <div className={line
                        ? "h-full rounded-xl border border-emerald-700 bg-emerald-50"
                        : "h-full rounded-xl border border-stone-200 bg-white"}>
                        <button
                          type="button"
                          className="flex min-h-[3.75rem] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left disabled:opacity-70 sm:gap-3 sm:px-3"
                          disabled={!selectable && !canFlagBlockedRetail}
                          onClick={() => edit(p)}
                        >
                          <span data-drink-picker-photo="" aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-stone-50 sm:size-11">
                            <SaleDrinkImage product={p}/>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-sm font-bold leading-tight text-stone-950 sm:text-base">{p.name} {p.size}</span>
                            <span className={p.available === 0 ? "mt-0.5 block text-xs font-semibold text-red-800" : "mt-0.5 block text-xs text-stone-600"}>
                              {p.available && p.available > 0 ? formatQuantity(p.available, p.bottles_per_crate) + " in stock" : available(p)}
                            </span>
                            {canFlagBlockedRetail && <span className="mt-0.5 block text-xs text-amber-900">Bottle price missing</span>}
                            {qtyInSale && <span className="mt-0.5 block text-xs font-semibold text-emerald-900">{qtyInSale} in sale</span>}
                          </span>
                          {amount && <span className="max-w-[42%] shrink-0 text-right" aria-label={line ? (line.loosePriceMode === "retail" ? "Crates wholesale, bottles retail: " : cardMode === "wholesale" ? "Wholesale total: " : cardMode === "retail" ? "Retail total: " : "Confirm pricing: ") + amount : cardMode + " price: " + (shownPrice?.primary ?? "")}>
                            <span className="block break-words text-sm font-bold leading-tight tabular-nums text-emerald-950">{amount}</span>
                            <span className="block text-xs text-stone-600">{line ? line.loosePriceMode === "retail" ? "Crates wholesale + retail bottles" : cardMode === "wholesale" ? "Wholesale total" : cardMode === "retail" ? "Retail total" : "Confirm pricing" : `per ${unit}`}</span>
                          </span>}
                          {selectable && <span className="ml-2 grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-900">
                            <SaleIcon name={line ? "edit" : "plus"} className="size-4"/>
                            <span className="sr-only">{line ? "Change quantity" : "Add this drink"}</span>
                          </span>}
                        </button>
                        {(setupIssue || shownPrice?.available === false || (missingRetail && runtime.rememberBlockedRetailPrice)) && (
                          missingRetail && runtime.rememberBlockedRetailPrice && links.sellingPrices && !runtime.readOnly
                          ? <button type="button" className="quiet-link mx-3 mb-2 inline-block text-sm" onClick={() => void openMissingRetailPrice(p.id)}>
                            Set retail bottle price
                          </button>
                          : <Link className="quiet-link mx-3 mb-2 inline-block text-sm"
                            href={!setupIssue && links.sellingPrices
                              ? links.sellingPrices(p.id,cardMode === "retail" ? "bottle" : "crate")
                              : links.product(p.id)}>
                            {setupIssue ? "Finish drink setup" : cardMode === "retail" ? "Set retail bottle price" : "Set wholesale crate price"}
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {visibleProducts.length === 0 && (
                <div className="rounded-xl border border-stone-200 bg-white p-5">
                  <p className="font-semibold">No drinks found</p>
                  <p className="mt-1 text-sm text-stone-600">Try a different name or size.</p>
                </div>
              )}
            </section>}
            {draft.lines.length > 0 && <div className="sale-sticky-actions sticky z-10 flex min-w-0 items-center gap-3 border-t border-stone-300 bg-background py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-stone-600">
                  {draft.lines.length} {draft.lines.length === 1 ? "drink" : "drinks"} in sale
                </p>
                <strong className="block truncate text-lg font-bold tabular-nums text-stone-950">
                  {total === undefined ? "Check prices" : formatNaira(total)}
                </strong>
              </div>
              <button
                type="button"
                className="primary min-h-12 shrink-0 gap-1.5 px-4"
                disabled={pending || Boolean(pricingIssue) || draftReview().warnings.length > 0}
                onClick={quickCheck}
              >
                {pending ? "Working…" : nextSkipsEmpties ? "Next: Payment" : "Next: Empty returns"}
                {!pending && <SaleIcon name="arrow" className="h-4 w-4" />}
              </button>
            </div>}
          </div>
        )}
        {step === "quantity" && product && (
          <>
            <div className="flex items-center gap-2.5 px-0.5 py-0.5">
              <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-soft)] sm:size-12">
                <SaleDrinkImage product={product}/>
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="break-words text-base font-bold text-stone-950 sm:text-lg">{product.name} {product.size}</h2>
                <p className="text-xs leading-5 text-stone-600">{available(product)}</p>
              </div>
            </div>
            <form
              className="sale-quantity-form space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (sessionExpired || saveUncertain) {
                  setMessage(sessionExpired ? saleSessionExpiredMessage : saleSaveUncertainMessage);
                  return;
                }
                try {
                  if (!pricingMode || !browsingMode) throw new Error(chooseSalePricingMessage);
                  const selected = quantity();
                  const sameQuantity = savedEditingLine &&
                    savedEditingLine.quantity.crates === selected.crates &&
                    savedEditingLine.quantity.fraction === selected.fraction &&
                    (savedEditingLine.quantity.eighths ?? 0) === (selected.eighths ?? 0) &&
                    savedEditingLine.quantity.bottles === selected.bottles;
                  const keepSnapshot = sameQuantity && (!savedEditingLine?.priceMode || savedEditingLine.priceMode === pricingMode) && savedEditingLine?.loosePriceMode === draft.editingLoosePriceMode;
                  const selectedPrice = priceSelection(product, selected);
                  const lines = keepSnapshot
                    ? draft.lines.map((line) => line.productId === product.id ? { ...line, priceMode:pricingMode, confirmedPriceMode:pricingMode } : line)
                    : putSaleLine(draft.lines, { productId:product.id, quantity:selected, priceMode:pricingMode, confirmedPriceMode:pricingMode, ...(draft.editingLoosePriceMode === "retail" ? {loosePriceMode:"retail" as const} : {}) }, product, priceSelection);
                  const editing = draft.lines.some((line) => line.productId === product.id);
                  const amount = (roundPerLine ? formatWholeNaira : formatNaira)(selectedPrice.lineTotal);
                  startTransition(async () => {
                    if (await sales.update({
                      lines, step: "drinks", editingId: "", editingPricingChoice: undefined, editingLoosePriceMode: undefined,
                      ...(editing ? {} : { productQuery: "" }),
                    })) {
                      setMessage("");
                      setCancelDraftId(null);
                      setNotice(keepSnapshot ? "Pricing confirmed. Your saved quantity is unchanged." :
                        product.name + " " + salePriceUnitLabel(selected) + (editing ? " updated" : " added to this sale") + " · " + amount);
                    }
                  });
                } catch (error) {
                  setMessage((error as Error).message);
                }
              }}
            >
              <details open={pricingMode ? undefined : true} className="group border-b border-[var(--rule)] px-0.5 text-sm">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
                  <span>{pricingMode === "retail" ? "Retail · Bottles" : pricingMode === "wholesale" ? "Wholesale · Crates" : "Choose pricing for this drink"}</span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-emerald-800">
                    Change pricing
                    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4" /></svg>
                  </span>
                </summary>
                <div role="group" aria-label="Pricing for this drink" className="grid grid-cols-2 gap-2 pb-2">
                  <button type="button" aria-pressed={pricingMode === "wholesale"} className={pricingMode === "wholesale" ? "primary !min-h-11 !py-1.5" : "secondary !min-h-11 !py-1.5"} onClick={() => requestQuantityMode("wholesale")}>Wholesale</button>
                  <button type="button" aria-pressed={pricingMode === "retail"} className={pricingMode === "retail" ? "primary !min-h-11 !py-1.5" : "secondary !min-h-11 !py-1.5"} disabled={product.bottle_price === null && (!runtime.rememberBlockedRetailPrice || runtime.readOnly)} onClick={() => requestQuantityMode("retail")}>Retail</button>
                </div>
                {requestedMode && requestedMode !== pricingMode && (
                  <div role="group" aria-label="Confirm price mode change" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <p className="font-bold text-amber-950">Switch this drink to {requestedMode === "retail" ? "Retail" : "Wholesale"}?</p>
                    <p className="mt-1 text-sm text-amber-950">The quantity entered on this screen will be cleared. Any drink already saved in this sale remains unchanged until you save a new quantity.</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button type="button" className="secondary min-h-11" onClick={() => setRequestedMode(null)}>Keep quantity</button>
                      <button type="button" className="primary min-h-11" onClick={() => update({ editingPricingChoice: requestedMode, editingLoosePriceMode: undefined, crates: "0", fraction: 0, eighths: 0, bottles: "0" })}>Yes, switch mode</button>
                    </div>
                  </div>
                )}
                {!pricingMode && savedEditingLine && <p className="pb-2 text-xs font-medium text-amber-900">Confirm pricing for this drink. Its quantity stays the same.</p>}
                {product.bottle_price === null && <div className="space-y-1 pb-2 text-xs font-medium text-amber-900">
                  <p>Retail bottle price not set. This does not change Wholesale pricing.</p>
                  {links.sellingPrices && (runtime.rememberBlockedRetailPrice && !runtime.readOnly
                    ? <button type="button" className="quiet-link text-sm" onClick={() => void openMissingRetailPrice(product.id)}>Set retail bottle price</button>
                    : <Link className="quiet-link text-sm" href={links.sellingPrices(product.id,"bottle")}>Set retail bottle price</Link>)}
                </div>}
              </details>
              {quantitySummary}
              {pricingMode === "wholesale" && (
                <>
              <div>
                <label htmlFor="sale-crates" className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span>Whole crates</span>{" "}
                  <span className="text-xs font-medium text-stone-600">{product.full_crate_price === null
                    ? "Price not set"
                    : `${formatNaira(product.full_crate_price)} each`}</span>
                </label>
                <div className="flex items-stretch gap-2">
                  <button type="button" className="secondary !min-h-11 w-11 shrink-0 !px-0 !py-0 text-xl" aria-label="Remove one whole crate" disabled={Boolean(cratesInputError) || Number(draft.crates) === 0} onClick={() => changeNumber("crates", -1)}>−</button>
                <input
                  className="h-11 !min-h-11 min-w-0 flex-1 !py-0 text-center text-2xl! font-bold tabular-nums"
                  id="sale-crates"
                  onFocus={selectDefaultZero}
                  onClick={selectDefaultZero}
                  disabled={product.full_crate_price === null}
                  inputMode="numeric"
                  pattern="[0-9]+"
                  required
                  maxLength={10}
                  value={draft.crates}
                  aria-invalid={Boolean(cratesInputError)}
                  aria-describedby={
                    cratesInputError ? "sale-crates-error" : undefined
                  }
                  onChange={(e) => update({ crates: e.target.value })}
                />
                  <button type="button" className="secondary !min-h-11 w-11 shrink-0 !px-0 !py-0 text-xl" aria-label="Add one whole crate" disabled={!canIncreaseQuantity("crates")} onClick={() => changeNumber("crates", 1)}>+</button>
                </div>
                {cratesInputError && (
                  <p
                    id="sale-crates-error"
                    role="alert"
                    className="mt-2 text-sm text-red-800"
                  >
                    {cratesInputError}
                  </p>
                )}
                {product.full_crate_price === null &&
                  Number(draft.crates) > 0 && (
                    <button
                      type="button"
                      className="quiet-link"
                      onClick={() => update({ crates: "0" })}
                    >
                      Remove unpriced crates
                    </button>
                  )}
              </div>
              <fieldset>
                <legend className="mb-2 font-semibold">
                  Part of a crate
                </legend>
                <div className="grid grid-cols-4 gap-1.5">
                  {(product.bottles_per_crate === 24 ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3]).map((part) => {
                    const eighths = (product.bottles_per_crate === 24 && part % 2 ? part : 0) as 0 | 1 | 3 | 5 | 7;
                    const fraction = (product.bottles_per_crate === 24 ? (part % 2 ? 0 : part / 2) : part) as 0 | 1 | 2 | 3;
                    const chosen = draft.fraction === fraction && (draft.eighths ?? 0) === eighths;
                    let amount: number | null = part === 0 ? 0 : null;
                    let disabled = false;
                    if (part) {
                      try { amount = priceSelection({ ...product, available: Number.MAX_SAFE_INTEGER }, { crates: 0, fraction, eighths, bottles: 0 }).lineTotal; } catch { disabled = true; }
                      try { priceSelection(product, { ...quantity(), fraction, eighths }); } catch { disabled = true; }
                    }
                    const fractionText = eighths ? eighths + "/8" : ["", "1/4", "1/2", "3/4"][fraction];
                    const fractionDisplay = eighths
                      ? ({1:"⅛",3:"⅜",5:"⅝",7:"⅞"} as const)[eighths]
                      : ["None", "¼", "½", "¾"][fraction];
                    const bottles = eighths ? eighths * 3 : product.bottles_per_crate * fraction / 4;
                    const partPrice = amount === null ? "Price unavailable" : formatNaira(amount);
                    return <button type="button" key={part} aria-pressed={chosen}
                      aria-label={part === 0 ? "None" : `${fractionText} crate, ${bottles} bottles, ${partPrice}`}
                      className={(chosen ? "primary" : "secondary") + " !min-h-11 !px-0.5 !py-1 text-xs leading-tight"} disabled={disabled} onClick={() => update({ fraction, eighths })}>
                      <span>
                        <span className={part > 0 ? "block text-lg leading-none" : undefined}>{fractionDisplay}</span>
                      </span>
                    </button>;
                  })}
                </div>
              </fieldset>
                </>
              )}
              {pricingMode === "retail" && (
                <div className="space-y-3">
                  <fieldset>
                    <legend className="mb-2 text-sm font-bold">Quick quantities</legend>
                    <div className="grid grid-cols-3 gap-2">
                      {[1, ...(product.bottles_per_crate % 2 === 0 ? [product.bottles_per_crate / 2] : []), product.bottles_per_crate].filter((n, index, all) => all.indexOf(n) === index).map((n) => (
                        <button
                          type="button"
                          key={n}
                          aria-pressed={draft.bottles === String(n)}
                          className={draft.bottles === String(n) ? "primary" : "secondary"}
                          disabled={(() => {
                            try {
                              priceQuantity(product, { crates: 0, fraction: 0, bottles: n });
                              return false;
                            } catch {
                              return true;
                            }
                          })()}
                          onClick={() => update({ bottles: String(n) })}
                        >
                          <span className="text-sm">{n} {n === 1 ? "bottle" : "bottles"}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </div>
              )}
              {pricingMode && (exactPricing&&pricingMode==="wholesale"
                ? <WholesaleBottleCounter retail={draft.editingLoosePriceMode==="retail"} count={Number(draft.bottles)||0} canAdd={canIncreaseQuantity("bottles")}
                    onChange={delta=>changeNumber("bottles",delta)} />
                : !exactPricing && pricingMode === "wholesale"
                  ? Number(draft.bottles) > 0 && <div role="alert" className="text-sm text-amber-900">
                    <p>{legacyWholesaleLooseMessage}</p>
                    <button type="button" className="quiet-link" onClick={() => update({ bottles: "0" })}>Remove loose bottles from this line</button>
                  </div>
                  : <div>
                <label htmlFor="sale-bottles" className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span>{pricingMode === "retail" ? "Bottles" : "Extra loose bottles"}</span>{" "}
                  <span className="text-xs font-medium text-stone-600">{product.bottle_price === null
                    ? "Price not set"
                    : `${formatNaira(product.bottle_price)} each`}</span>
                </label>
                <div className="flex items-stretch gap-2">
                  <button type="button" className="secondary !min-h-11 w-11 shrink-0 !px-0 !py-0 text-xl" aria-label="Remove one bottle" disabled={Boolean(bottlesInputError) || Number(draft.bottles) === 0} onClick={() => changeNumber("bottles", -1)}>−</button>
                <input
                  className="h-11 !min-h-11 min-w-0 flex-1 !py-0 text-center text-2xl! font-bold tabular-nums"
                  id="sale-bottles"
                  onFocus={selectDefaultZero}
                  onClick={selectDefaultZero}
                  disabled={product.bottle_price === null}
                  inputMode="numeric"
                  pattern="[0-9]+"
                  required
                  maxLength={10}
                  value={draft.bottles}
                  aria-invalid={Boolean(bottlesInputError)}
                  aria-describedby={
                    bottlesInputError ? "sale-bottles-error" : undefined
                  }
                  onChange={(e) => update({ bottles: e.target.value })}
                />
                  <button type="button" className="secondary !min-h-11 w-11 shrink-0 !px-0 !py-0 text-xl" aria-label="Add one bottle" disabled={!canIncreaseQuantity("bottles")} onClick={() => changeNumber("bottles", 1)}>+</button>
                </div>
                {bottlesInputError && (
                  <p
                    id="sale-bottles-error"
                    role="alert"
                    className="mt-2 text-sm text-red-800"
                  >
                    {bottlesInputError}
                  </p>
                )}
                {product.bottle_price === null && Number(draft.bottles) > 0 && (
                  <button
                    type="button"
                    className="quiet-link"
                    onClick={() => update({ bottles: "0" })}
                  >
                    Remove unpriced bottles
                  </button>
                )}
              </div>)}
              {pricingMode === "wholesale" && ((runtime.looseRetailPriceEnabled && exactPriceVersion === FIVE_NAIRA_PRICE_VERSION && Number(draft.crates)>0 && Number(draft.bottles)>0 && !draft.fraction && !draft.eighths) || draft.editingLoosePriceMode !== undefined) && (
                <fieldset className="space-y-1">
                  <legend className="text-sm font-semibold">Price for loose bottles</legend>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" aria-pressed={draft.editingLoosePriceMode === undefined} className={draft.editingLoosePriceMode === undefined ? "primary !min-h-11" : "secondary !min-h-11"} onClick={() => update({editingLoosePriceMode:undefined})}>Wholesale</button>
                    <button type="button" disabled={!runtime.looseRetailPriceEnabled || exactPriceVersion !== FIVE_NAIRA_PRICE_VERSION || product.bottle_price === null || Number(draft.crates)<1 || Number(draft.bottles)<1 || Boolean(draft.fraction||draft.eighths)} aria-pressed={draft.editingLoosePriceMode === "retail"} className={draft.editingLoosePriceMode === "retail" ? "primary !min-h-11" : "secondary !min-h-11"} onClick={() => update({editingLoosePriceMode:"retail"})}>Retail {product.bottle_price===null?"":formatNaira(product.bottle_price)+"/bottle"}</button>
                  </div>
                </fieldset>
              )}
              {!preview && quantityError && <p role="alert" className="text-red-800">{quantityError}</p>}
              <div className="sale-sticky-actions sticky z-10 -mx-4 flex items-center gap-2 border-t border-stone-200 bg-background px-4 py-2 sm:mx-0 sm:px-0">
                <button
                  type="button"
                  className="secondary !min-h-11 shrink-0 !px-3 !py-2"
                  onClick={backToDrinks}
                >
                  Back to drinks
                </button>
                <button type="submit" className="primary !min-h-11 min-w-0 flex-1 !py-2" disabled={!preview}>
                  {draft.lines.some((l) => l.productId === product.id)
                    ? "Save quantity"
                    : "Add to sale"}
                </button>
              </div>
            </form>
          </>
        )}
        {step === "quantity" && !product && (
          <>
            <SaleFeedback title="Drink unavailable"><p>Go back to Drinks and choose another one.</p></SaleFeedback>
            <button
              className="secondary w-full"
              onClick={backToDrinks}
            >
              Back to drinks
            </button>
          </>
        )}
        {step === "empties" && (
          <SaleEmptiesStep
            draft={draft}
            catalog={catalog}
            update={(patch) => update(patch.optionalDepositKey || patch.oweEmptiesKey
              ? {...patch,businessDate:emptiesChoiceDate}
              : patch)}
            onBack={() => update({ step: "drinks" })}
            carryCrateStock={showCarryOnEmpties?bareCrateStock:undefined}
            combinedCarryDepositEnabled={combinedReady}
            newDepositTerms={newDepositTerms}
            {...(scope.kind==="depot" ? {
              businessId:scope.businessId,
              extraEmptiesEnabled:runtime.extraEmptiesEnabled,
              previewOlderEmpties:runtime.previewOlderEmpties,
              allowDepositCheckout:(match:ReturnType<typeof matchSaleEmpties>)=>checkoutDeposit(
                Boolean(customer?.empties_deposit_required),match,depositRates,draft.depositAgreement??standardOfferAgreement,carryForDeposit,
              ).state==="ready",
              ...(allowOptionalDeposit ? {
                optionalDepositOffer: optionalOffer,
                oweEmptiesOffer: oweOffer,
                quoteDepositAmount: (match: ReturnType<typeof matchSaleEmpties>) => {
                  const quote = checkoutDeposit(true, match, depositRates,draft.depositAgreement??standardOfferAgreement,carryForDeposit);
                  return quote.state === "ready" ? quote.amount : null;
                },
              } : {}),
              describeDepositIssue: (match: ReturnType<typeof matchSaleEmpties>) => {
                const issue = checkoutDeposit(Boolean(customer?.empties_deposit_required) || allowOptionalDeposit, match, depositRates,draft.depositAgreement??standardOfferAgreement,carryForDeposit);
                if (issue.state !== "blocked" || issue.reason === "review-empties") return null;
                const crateName = "crateTypeId" in issue
                  ? catalog.crateTypes.find(crate => crate.id === issue.crateTypeId)?.name : undefined;
                return { message: depositCheckoutIssueText(issue, crateName), canOpenPrices: issue.reason !== "invalid" && issue.reason !== "combined-agreement" };
              },
              refreshDepositPrices: runtime.refreshDepositPrices ? () => {
                if (refreshingDepositPrices.current) return;
                refreshingDepositPrices.current = true;
                setCheckedDepotDeposit(null);
                void runtime.refreshDepositPrices?.()
                  .then(rates => setDepositRates(rates))
                  .catch(() => setDepositRates(null))
                  .finally(() => { refreshingDepositPrices.current = false; });
              } : undefined,
            }:{})}
          />
        )}
        {step === "payment" && (
          <>
            {(oweChoiceStale || optionalDeposit.status==="recheck") && <p role="alert" className="text-sm text-amber-950">
              The empties or deposit details changed. Go back to Empties and choose again.
            </p>}
            {oneOffPaymentBlocked && <p role="alert" className="text-sm text-amber-950">
              Use one payment method for the drinks and record old-debt payments separately.
            </p>}
            {scope.kind === "depot" && customer && !walkIn && !runtime.readOnly && !saveUncertain &&
              runtime.extraEmptiesEnabled === true && runtime.previewOlderEmpties &&
              emptiesReview && hasNoExpectedSaleEmpties(emptiesReview) &&
              !hasSeparateLooseRate && draft.issuedCrate === undefined && draft.bareCrates === undefined &&
              draft.depositAgreement === undefined && (
              <button type="button" className="secondary min-h-11 w-full"
                disabled={pending || reviewBusy || sessionExpired}
                onClick={() => update({ step: "empties" })}>
                {draft.extraEmpties?.length ? "Edit earlier empty returns" : "Customer returned earlier empties"}
              </button>
            )}
            <fieldset disabled={pending || reviewBusy} aria-label="Payment details" className="relative isolate z-0 min-w-0">
              <section id="sale-method" tabIndex={-1} aria-label="Payment and customer balance"
                className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-[0_4px_18px_rgba(16,65,46,0.07)]">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-800 px-4 py-3.5 text-white">
                  <div className="min-w-0">
                    <h2 className="text-sm font-medium text-emerald-100">Today&apos;s sale</h2>
                  </div>
                  <strong className="min-w-0 break-words text-2xl font-bold tracking-tight tabular-nums text-white [overflow-wrap:anywhere]">
                    {total === undefined ? "Check drinks" : formatNaira(total)}
                  </strong>
                </div>
                <div className="px-3 pb-4 pt-3 sm:px-4">
                {draft.paymentMode === "multi" ? (
                  multiEnabled ? (
                    <MultiPaymentPanel draft={draft} saleTotal={total} oldDebt={oldDebtAmount}
                      oldDebtError={debtErrorMessage} onRetryDebt={() => setDebtRefresh(n => n + 1)}
                      update={update} onUseSingle={useMultiSingle} confirmedChangeOwed={issuedChange?.changeOwed}/>
                  ) : (
                    <div id="sale-split-payment" role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                      Multiple payment methods are temporarily unavailable. Your amounts are preserved;
                      pause this sale until the feature returns. Do not record them under one method.
                    </div>
                  )
                ) : (
                <>
                <div>
                  <p className="mb-2 text-sm font-semibold tracking-tight text-stone-900">How was it paid?</p>
                  <div role="group" aria-label="How the customer paid"
                    className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                    {(["cash", "transfer", "pos"] as const).map((method) => (
                      <button key={method} type="button"
                        className={draft.paymentMode !== "split" && draft.paymentMethod === method
                          ? "flex min-h-12 items-center justify-center gap-2 rounded-xl border border-emerald-800 bg-emerald-900 px-2 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors"
                          : "flex min-h-12 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50/70 px-2 py-2.5 text-sm font-semibold text-stone-800 transition-colors hover:border-emerald-300 hover:bg-emerald-50"}
                        aria-pressed={draft.paymentMode !== "split" && draft.paymentMethod === method}
                        onClick={() => chooseSingleMethod(method)}>
                        <SaleIcon name={method} className="hidden size-4 shrink-0 min-[360px]:block" />
                        {method === "cash" ? "Cash" : method === "transfer" ? "Transfer" : "POS"}
                      </button>
                    ))}
                    {(splitEnabled || multiEnabled) && (
                      <button type="button"
                        className={draft.paymentMode === "split"
                          ? "col-span-full flex min-h-11 items-center justify-center gap-2 rounded-xl border border-emerald-800 bg-emerald-900 px-2 text-sm font-semibold text-white sm:col-span-1"
                          : "col-span-full flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50/70 px-2 text-sm font-semibold text-stone-800 sm:col-span-1"}
                        aria-pressed={draft.paymentMode === "split"}
                        onClick={() => setPaymentModeSafely(multiEnabled ? "multi" : "split")}>
                        <SaleIcon name="split" className="h-[18px] w-[18px] shrink-0" />
                        {multiEnabled ? "Multiple methods" : "Cash + Transfer"}
                      </button>
                    )}
                  </div>
                  {draft.paymentMode === "split" && Number(draft.splitCash) > 0 &&
                    Number(draft.splitTransfer) > 0 && (
                    <p className="mt-2 text-xs text-stone-600">Both methods have money entered. Change one amount to ₦0 before switching to one method.</p>
                  )}
                  {requestedPaymentMode && (
                    <div role="group" aria-label="Confirm payment method change"
                      className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                      <p className="font-semibold text-stone-900">Change payment method?</p>
                      <p className="mt-1 text-stone-700">
                        {requestedPaymentMode === "split"
                          ? "The previous payment amount will reset. Enter Cash and Transfer received."
                          : requestedPaymentMode === "multi"
                            ? "Your recorded payment will be carried into multiple methods. You can then add POS, Cash or Transfer."
                          : draft.paymentMode === "split"
                            ? splitConversionPreview?.issue
                              ? "The Cash + Transfer amounts cannot be verified. Changing methods will clear those amounts and reset both payments to ₦0. Keep the current method if this is not what you want."
                              : "The split breakdown will be cleared and the verified received amount will be used."
                            : "The amount stays the same, but its payment method will change."}
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button type="button" className="secondary min-h-11 text-sm"
                          onClick={() => { setRequestedPaymentMode(null); setRequestedSingleMethod(null); }}>Keep current</button>
                        <button type="button" className="primary min-h-11 text-sm"
                          onClick={() => applyPaymentMode(requestedPaymentMode, requestedSingleMethod ?? "")}>Confirm change</button>
                      </div>
                    </div>
                  )}
                  {draft.paymentMode === "split" && !splitEnabled && (
                    <div id="sale-split-payment" role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                      <p>Cash + Transfer is temporarily unavailable. Keep both real payment methods recorded. If both have money entered, pause this sale until split payments return; do not record them as one method.</p>
                      <p className="mt-1 font-semibold">Cash {draft.splitCash ? formatNaira(Number(draft.splitCash)) : "—"} · Transfer {draft.splitTransfer ? formatNaira(Number(draft.splitTransfer)) : "—"}</p>
                      {!(Number(draft.splitCash) > 0 && Number(draft.splitTransfer) > 0) && (
                        <button type="button" className="secondary mt-2 w-full min-h-11"
                          onClick={() => setPaymentModeSafely("single")}>Return to one method</button>
                      )}
                    </div>
                  )}
                </div>

                {draft.paymentMode !== "split" && (
                  <div className="mt-4 border-t border-stone-100 pt-3">
                    <label className="mb-1 text-sm" htmlFor="sale-paid">Received for today&apos;s sale (₦)</label>
                    <div className="flex min-w-0 gap-2">
                      <input id="sale-paid" className="min-w-0 flex-1" inputMode="numeric" pattern="[0-9]+" maxLength={12}
                        onFocus={selectDefaultZero} onClick={selectDefaultZero}
                        value={draft.paid} aria-invalid={Boolean(paymentInputError && !cashChange)}
                        aria-describedby={paymentInputError || cashChange ? "sale-paid-error" : undefined}
                        onChange={(event) => update({ paid: event.target.value })} />
                      <button type="button" className="secondary min-h-11 shrink-0 px-3 text-sm"
                        disabled={total === undefined || cashChange !== null}
                        onClick={() => total !== undefined && update({ paid: String(total) })}>
                        Full
                      </button>
                    </div>
                    {cashChange ? (
                      <div id="sale-paid-error" className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                        <p className="font-semibold">Change to give back: {formatNaira(cashChange.change)}</p>
                        <p className="mt-1">Give back {formatNaira(cashChange.change)} before tapping Review. The sale records only {formatNaira(cashChange.salePaid)}. If you still owe the change, don&apos;t continue.</p>
                      </div>
                    ) : paymentInputError && <p id="sale-paid-error" role="alert" className="mt-1 text-sm text-red-800">{paymentInputError}</p>}
                    {Number(draft.paid) === 0 && <p className="mt-1 text-xs text-stone-500">{walkIn ? "A walk-in sale must be paid in full." : "₦0 means the customer will pay later."}</p>}
                  </div>
                )}

                {draft.paymentMode === "split" && splitEnabled && (
                  <div id="sale-split-payment" tabIndex={-1} className="mt-4 border-t border-stone-100 pt-3">
                    <p className="mb-2 text-sm font-semibold text-stone-900">Amount received</p>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="min-w-0">
                        <label className="mb-1 text-xs" htmlFor="sale-cash-received">Cash (₦)</label>
                        <input id="sale-cash-received" inputMode="numeric" pattern="[0-9]+" maxLength={12}
                          value={draft.splitCash} onFocus={selectDefaultZero} onClick={selectDefaultZero}
                          onChange={(event) => updateSplitTender("splitCash", event.target.value)} />
                      </div>
                      <div className="min-w-0">
                        <label className="mb-1 text-xs" htmlFor="sale-transfer-received">Transfer (₦)</label>
                        <input id="sale-transfer-received" inputMode="numeric" pattern="[0-9]+" maxLength={12}
                          value={draft.splitTransfer} onFocus={selectDefaultZero} onClick={selectDefaultZero}
                          onChange={(event) => updateSplitTender("splitTransfer", event.target.value)} />
                      </div>
                    </div>
                    {splitEntry && splitEntry.issue === null && splitEntry.received !== null &&
                      ((Number(draft.splitCash) > 0 && Number(draft.splitTransfer) === 0) ||
                       (Number(draft.splitTransfer) > 0 && Number(draft.splitCash) === 0)) && (
                      <button type="button" className="mt-2 text-sm font-semibold text-emerald-900 underline underline-offset-2"
                        onClick={() => update({
                          paymentMode: "single",
                          paymentMethod: Number(draft.splitCash) > 0 ? "cash" : "transfer",
                          ...oneMethodAmountsFromReceived(splitEntry),
                          splitCash: "0", splitTransfer: "0", splitCashToSale: "",
                        })}>
                        Only one method received? Switch to {Number(draft.splitCash) > 0 ? "Cash" : "Transfer"}
                      </button>
                    )}
                    {Number(draft.splitCash) === 0 && Number(draft.splitTransfer) === 0 &&
                      Number(draft.oldDebtPaid) === 0 && (
                      <button type="button" className="mt-2 text-sm font-semibold text-emerald-900 underline underline-offset-2"
                        onClick={() => update({ paymentMode: "single", paymentMethod: "", paid: "0",
                          oldDebtPaid: "0", splitCash: "0", splitTransfer: "0", splitCashToSale: "" })}>
                        No payment today? Record as pay later
                      </button>
                    )}
                    {splitEntry?.issue && (
                      <p role="alert" className="mt-2 rounded-md bg-amber-50 p-2 text-sm text-amber-950">{splitEntry.issue}</p>
                    )}
                    {splitEntry && splitEntry.extraForOldDebt > 0 && oldDebtAmount !== null &&
                      Number(draft.oldDebtPaid) + splitEntry.extraForOldDebt <= oldDebtAmount && (
                      <button type="button" className="secondary mt-2 min-h-11 w-full text-sm"
                        onClick={() => updateSplitOldDebt(String(Number(draft.oldDebtPaid) + splitEntry.extraForOldDebt))}>
                        Apply extra {formatNaira(splitEntry.extraForOldDebt)} to old debt
                      </button>
                    )}
                    {Number(draft.oldDebtPaid) === 0 && draft.splitCashToSale !== "" && (
                      <button type="button" className="secondary mt-2 min-h-11 w-full text-sm"
                        onClick={() => update({ splitCashToSale: "" })}>
                        Clear previous Cash allocation
                      </button>
                    )}
                    {splitEntryNeedsSync && splitEntry?.salePaid !== null && (
                      <button type="button" className="secondary mt-2 min-h-11 w-full text-sm"
                        onClick={() => update({ paid: String(splitEntry.salePaid) })}>
                        Reconcile resumed payment to {formatNaira(splitEntry.received ?? 0)}
                      </button>
                    )}
                  </div>
                )}

                {(!walkIn || Number(draft.oldDebtPaid) !== 0) && <div id="sale-previous-debt" tabIndex={-1} className="mt-4 border-t border-stone-100 pt-3">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-stone-800">Previous debt</span>
                    <strong className="tabular-nums text-stone-900">
                      {oldDebtAmount === null ? "Checking…" : formatNaira(oldDebtAmount)}
                    </strong>
                  </div>
                  {debtChecking && <p role="status" className="mt-1 text-xs text-stone-600">Checking the current balance…</p>}
                  {debtErrorMessage && (
                    <div role="alert" className="mt-2 flex items-center justify-between gap-2 text-sm text-amber-950">
                      <span>{debtErrorMessage}</span>
                      <button type="button" className="secondary shrink-0 min-h-11 px-2 text-sm"
                        onClick={() => setDebtRefresh((value) => value + 1)}>Retry</button>
                    </div>
                  )}
                  {oldDebtAmount === 0 && needsClearHiddenOldDebtPayment(draft.oldDebtPaid) && (
                    <div className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950">
                      Previous debt is cleared. Remove the old-debt payment to continue.
                      <button type="button" className="secondary mt-2 w-full min-h-11 text-sm"
                        onClick={() => splitEnabled && draft.paymentMode === "split" ?
                          updateSplitOldDebt("0") : update({ oldDebtPaid: "0", splitCashToSale: "" })}>
                        Clear old-debt payment
                      </button>
                    </div>
                  )}
                  {oldDebtAmount !== null && oldDebtAmount > 0 && (
                    <details open={Number(draft.oldDebtPaid) > 0 || Boolean(oldDebtInputError)}
                      className="mt-2 rounded-lg border border-stone-200 px-3 py-2">
                      <summary className="flex min-h-11 cursor-pointer items-center py-2 text-sm font-semibold text-emerald-900">
                        {Number(draft.oldDebtPaid) > 0
                          ? `${formatNaira(Number(draft.oldDebtPaid))} paying old debt · Change`
                          : "Pay some old debt (optional)"}
                      </summary>
                      <p className="mt-1 text-xs text-stone-600">Only money actually received can be applied to previous debt.</p>
                      <label className="mb-1 mt-2 text-sm" htmlFor="sale-old-debt-paid">Amount for old debt (₦)</label>
                      <input id="sale-old-debt-paid" inputMode="numeric" pattern="[0-9]+" maxLength={12}
                        onFocus={selectDefaultZero} onClick={selectDefaultZero}
                        value={draft.oldDebtPaid} aria-invalid={Boolean(oldDebtInputError)}
                        aria-describedby={oldDebtInputError ? "old-debt-payment-error" : undefined}
                        onChange={(event) => draft.paymentMode === "split" && splitEnabled
                          ? updateSplitOldDebt(event.target.value)
                          : update({ oldDebtPaid: event.target.value, splitCashToSale: "" })} />
                      {oldDebtInputError && <p id="old-debt-payment-error" role="alert" className="mt-1 text-sm text-red-800">{oldDebtInputError}</p>}
                      {draft.paymentMode === "split" && splitEnabled && Number(draft.oldDebtPaid) > 0 && (
                        <details open={draft.splitCashToSale !== ""} className="mt-2 rounded-lg border border-stone-200 px-2 py-2">
                          <summary className="cursor-pointer text-xs font-semibold text-emerald-900">
                            Adjust Cash used for today&apos;s sale
                          </summary>
                          <label className="mt-2 text-sm" htmlFor="sale-split-cash-sale">Cash for today&apos;s sale (₦)</label>
                          <input id="sale-split-cash-sale" inputMode="numeric" pattern="[0-9]+" maxLength={12}
                            placeholder="Cash first" value={draft.splitCashToSale}
                            onChange={(event) => update({ splitCashToSale: event.target.value })} />
                          {splitLegsPreview && (
                            <p className="mt-1 text-xs text-stone-600">
                              Today&apos;s sale: Cash {formatNaira(splitLegsPreview[0].saleAmount)} + Transfer {formatNaira(splitLegsPreview[1].saleAmount)}.
                              Old debt: Cash {formatNaira(splitLegsPreview[0].oldDebtAmount)} + Transfer {formatNaira(splitLegsPreview[1].oldDebtAmount)}.
                            </p>
                          )}
                        </details>
                      )}
                    </details>
                  )}
                </div>}
                </>
                )}
                <dl className="mt-4 grid grid-cols-1 gap-x-3 rounded-xl border border-emerald-100 bg-gradient-to-b from-emerald-50/80 to-white dark:from-emerald-950/60 dark:to-[#192821] px-3 py-3 text-sm min-[440px]:grid-cols-2 sm:px-4" aria-live="polite">
                    <div className="min-w-0">
                      <dt className="text-xs font-semibold uppercase tracking-wide text-emerald-800">{scope.kind==="depot"?"Collect now":"Received now"}</dt>
                      <dd className="mt-1 break-words text-xl font-bold tabular-nums text-emerald-950 [overflow-wrap:anywhere]">
                        {scope.kind==="depot" ? collectTotal===null?"—":formatNaira(collectTotal)
                          : paymentBreakdown ? formatNaira(paymentBreakdown.collectNow)
                          : multiEntry?.received !== null && multiEntry?.received !== undefined
                            ? formatNaira(multiEntry.received)
                          : splitEntry?.received !== null && splitEntry?.received !== undefined
                            ? formatNaira(splitEntry.received) : "—"}
                      </dd>
                    </div>
                    <div className="mt-3 min-w-0 min-[440px]:mt-0">
                      <dt className="text-xs font-semibold uppercase tracking-wide text-stone-600">Unpaid today</dt>
                      <dd className="mt-1 break-words text-xl font-bold tabular-nums text-stone-900 [overflow-wrap:anywhere]">
                        {paymentBreakdown ? formatNaira(paymentBreakdown.saleRemaining) : "—"}
                      </dd>
                    </div>
                  {depotDeposit.state==="ready"&&<div className="col-span-full mt-3 flex justify-between gap-3">
                    <dt>Refundable deposit <span className="block text-xs text-stone-600">Separate from payment for the drinks.</span></dt>
                    <dd className="font-semibold">{formatNaira(depotDeposit.amount)}</dd>
                  </div>}
                  {!walkIn && <>
                  <div className="col-span-full mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-emerald-100 pt-2.5">
                    <dt className="text-stone-600">Old debt left</dt>
                    <dd className="min-w-0 break-words text-right font-semibold tabular-nums [overflow-wrap:anywhere]">
                      {paymentBreakdown && oldDebtAmount !== null
                        ? formatNaira(paymentBreakdown.oldDebtRemaining)
                        : "Confirm on Review"}
                    </dd>
                  </div>
                  <div className="col-span-full mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <dt className="font-semibold text-stone-900">Total customer will owe</dt>
                    <dd className="min-w-0 break-words text-right text-base font-bold tabular-nums text-amber-900 [overflow-wrap:anywhere]">
                      {paymentBreakdown && oldDebtAmount !== null
                        ? formatNaira(paymentBreakdown.totalOwedAfter)
                        : "Confirm on Review"}
                    </dd>
                  </div>
                  </>}
                </dl>
                </div>
              </section>
              {(showBareCratePicker || showLegacyIssuedCrate) && (draft.extraEmpties?.length ?? 0) > 0 && (
                <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-950">
                  Outgoing carry crates and extra or earlier empty returns can’t be saved together yet. Leave carry crates blank, or go back to Empties to remove the extra return.
                </p>
              )}
              {showBareCratePicker && bareCrateStock && <CheckoutBareCratePicker stock={bareCrateStock}
                selected={selectedBareCrates} onChange={bareCrates=>update({bareCrates})} />}
              {showLegacyIssuedCrate && runtime.issuedCrates && <section id="sale-issued-extra-crate" tabIndex={-1}
                aria-label="Separate empty crate and change" className="mt-3 space-y-2 rounded-xl border border-stone-200 p-3">
                <label htmlFor="extra-crate-choice" className="block font-semibold">Empty crate the customer took</label>
                <select id="extra-crate-choice" className="min-h-11 w-full" value={pickedExtraCrate?.crateTypeId??""} onChange={event=>{
                  setExtraCrateChoice(activeId!==null ? {draftId:activeId,crateTypeId:event.target.value} : null);
                  update({issuedCrate:undefined});
                }}>
                  <option value="">Choose a crate</option>
                  {runtime.issuedCrates.map(crate=><option key={crate.crateTypeId} value={crate.crateTypeId}>{crate.name} · {crate.pocketCount} pockets</option>)}
                </select>
                {candidateIssuedChange && <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" checked={Boolean(issuedChange)} disabled={!pickedExtraCrate||!owesThisSale}
                    onChange={event=>{
                      if(!event.target.checked){update({issuedCrate:undefined});return;}
                      const key=draft.oweEmptiesKey;
                      if(!pickedExtraCrate||!owesThisSale||typeof key!=="string")return;
                      update({paid:String(candidateIssuedChange.salePaid),issuedCrate:{
                        crateTypeId:pickedExtraCrate.crateTypeId,pocketCount:pickedExtraCrate.pocketCount,
                        family:pickedExtraCrate.family,observedStock:pickedExtraCrate.observedStock,emptiesKey:key,
                        cashReceived:draft.multiReceived.cash,transferReceived:draft.multiReceived.transfer,changeStillOwed:true,
                        ...(exactPricing?{exactPriceVersion}:{}),
                      }});
                    }}/>
                  We still owe the customer {formatNaira(candidateIssuedChange.changeOwed)} change
                </label>}
                {issuedChange&&<p className="text-sm text-emerald-950">No deposit or previous-debt payment will be recorded.</p>}
              </section>}
            </fieldset>
            {/* Keep the action visible above the mobile tabs and above the
                payment fieldset's isolated stacking context when they overlap. */}
            <div className="sale-sticky-actions sticky z-20 -mx-4 space-y-2 border-t border-stone-200 bg-background px-4 py-2 sm:mx-0 sm:px-0">
            {paymentIssue && (
              <SaleFeedback id="payment-review-help" title="Check payment before continuing" tone="warning"><p>{paymentIssue.message}</p>{looseRateCombinationIssue && <button type="button" className="quiet-link mt-2" onClick={()=>update({step:"drinks"})}>Review drink prices</button>}{extraEmptiesCombinationIssue && <button type="button" className="quiet-link mt-2" onClick={()=>update({step:"empties"})}>Edit empty returns</button>}{extraEmptiesCombinationIssue && draft.depositAgreement!==undefined && <button type="button" className="quiet-link mt-2" onClick={()=>{update({depositAgreement:undefined});setCheckedDepotDeposit(null);}}>Use normal deposit instead</button>}</SaleFeedback>
            )}
            {!paymentIssue && oldDebtAmount === null && (
              <p role="status" className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700">
                Previous balance will be checked securely when you tap Review. No payment toward old debt will be recorded.
              </p>
            )}
            {!paymentIssue && paymentDisplayMessage && (
              isSaleReviewProgressMessage(paymentDisplayMessage) ? (
                <p id="payment-review-progress" role="status" className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm font-semibold text-stone-700">
                  {paymentDisplayMessage}
                </p>
              ) : (
                <SaleFeedback id="payment-review-error" title="Couldn’t continue to review"><p>{paymentDisplayMessage}</p></SaleFeedback>
              )
            )}
            <div className="flex items-center gap-3">
            <button
              className="secondary min-h-12 shrink-0 px-4"
              disabled={navigationBusy}
              onClick={() => update({ step: backStep ?? "empties" })}
            >
              Back
            </button>
            <button
              type="button"
              className="primary min-w-0 flex-1"
              disabled={reviewBusy}
              aria-describedby={paymentIssue ? "payment-review-help" : undefined}
              onClick={() => {
                if (pricingIssue) {
                  setMessage(pricingIssue);
                  return;
                }
                if (paymentIssue) {
                  // Explain why the tap cannot advance, rather than only
                  // scrolling to a field (which appeared to do nothing).
                  setMessage(paymentIssue.message);
                  const target = document.getElementById(paymentIssue.target);
                  target?.scrollIntoView({ behavior: "smooth", block: "center" });
                  target?.focus({ preventScroll: true });
                  return;
                }
                if (reviewBusyRef.current) return;
                reviewBusyRef.current = true;
                setReviewBusy(true);
                // Immediate visible acknowledgement proves the tap was received.
                // This also distinguishes a blocked network read from a blocked
                // draft-storage write on the customer's phone.
                const requestId = ++reviewFeedbackAttempt.current;
                setReviewFeedbackContext({ customerId: customer?.id ?? null, activeId });
                setMessage(saleReviewCheckingMessage);
                const clearOwnProgress = () => setMessage((current) =>
                  clearOwnSaleReviewProgress(current, requestId, reviewFeedbackAttempt.current));
                void (async () => {
                  try {
                    const customerForReview = customer?.id;
                    const saleForReview = activeId;
                    if (!customerForReview) {
                      setMessage("Choose a customer first.");
                      return;
                    }
                    const reviewIsCurrent = () =>
                      checkoutContext.current.customerId === customerForReview &&
                      checkoutContext.current.activeId === saleForReview &&
                      checkoutContext.current.step === "payment" &&
                      reviewFeedbackAttempt.current === requestId;
                    let fresh: SaleCatalog;
                    let latestDebt: number;
                    let freshDepositRates: CheckoutDepositRates | null = null;
                    try {
                      // A stalled background Server Function must not block
                      // payment Review. This independent HTTP read is abortable.
                      const controller = new AbortController();
                      const timeout = window.setTimeout(() => controller.abort(), 20000);
                      let response: Awaited<ReturnType<typeof requestSaleReview>>;
                      try {
                        response = await requestSaleReview(customerForReview, controller.signal);
                      } finally {
                        window.clearTimeout(timeout);
                      }
                      // Auth expiry affects the entire checkout, even if another
                      // customer or draft was selected while the request ran.
                      if ("error" in response && response.code === "session_expired") {
                        setSessionExpired(true);
                        setMessage(saleSessionExpiredMessage);
                        return;
                      }
                      // Customer-bound responses belong only to their original
                      // customer, active sale and payment step.
                      if (!reviewIsCurrent()) {
                        clearOwnProgress();
                        return;
                      }
                      if ("error" in response) {
                        const errorMessage = response.error ?? saleNetworkMessage;
                        if (response.code === "debt_unavailable") {
                          if (debtKey) setDebtError({ key: debtKey, message: errorMessage });
                        }
                        setMessage(errorMessage);
                        return;
                      }
                      fresh = response.catalog;
                      if(scope.kind==="depot") {freshDepositRates=response.depositRates??null;setDepositRates(freshDepositRates);}
                      latestDebt = response.amount;
                      setMessage(saleReviewOpeningMessage);
                      if (activeId) setVerifiedId(activeId);
                      setCheckError("");
                    } catch {
                      // Any failed/hung request returns an actionable message
                      // beside Review. A retry creates a new independent fetch.
                      if (reviewIsCurrent())
                        setMessage("Could not check this sale. Check your connection and tap Review again.");
                      else clearOwnProgress();
                      return;
                    }
                    try {
                      // Review is the authority. Invalidate any older preview
                      // request BEFORE installing this balance, or a stale
                      // response could overwrite it after navigation.
                      debtPreviewGeneration.current++;
                      debtPreviewAbort.current?.abort();
                      debtPreviewAbort.current = null;
                      if (debtKey) setOldDebt({ key: debtKey, amount: latestDebt });
                      setDebtError(null);
                      salePaymentTotals(total!, Number(reviewSalePaid), latestDebt, Number(draft.oldDebtPaid));
                      setCatalog(fresh);
                      const freshEmpties = matchSaleEmpties(draft, fresh);
                      const lines = draft.lines.map((line) => {
                        const p = fresh.products.find(
                          (item) => item.id === line.productId,
                        );
                        if (!p) throw new Error("Drink unavailable.");
                        if(line.loosePriceMode!==undefined){
                          const previous=catalog.products.find(item=>item.id===line.productId);
                          if(!previous||p.full_crate_price!==previous.full_crate_price||p.bottle_price!==previous.bottle_price) throw new Error("The crate or loose-bottle price changed. Review both prices before continuing.");
                        }
                        if (!exactPricing) priceQuantity(p, line.quantity);
                        return reviewedLine(line, p);
                      });
                      if(exactPricing&&Number(exactDraftQuote(lines,fresh.products,exactPriceVersion).totalKobo)/100!==total)
                        throw new Error("The sale total changed. Check the new price and confirm payment before reviewing.");
                      if (issuedChange && (!owesThisSale || oweOffer(freshEmpties)!==draft.oweEmptiesKey ||
                          saleTotal(lines,fresh.products)!==total)) {
                        throw new Error("The drinks or empties changed. Review the crate and change again.");
                      }
                      if (hasBareCrateIntent) {
                        const freshCustomer=fresh.customers.find(item=>item.id===customerForReview);
                        const freshTotal=exactPricing
                          ? Number(exactDraftQuote(lines,fresh.products,exactPriceVersion).totalKobo)/100
                          : saleTotal(lines,fresh.products);
                        const freshCarryDeposit=Boolean(freshCustomer && combinedSelection && combinedCarryReviewMatches({
                          enabled:agreementCanUse && !owesThisSale, requiredBefore:customer?.empties_deposit_required===true,
                          requiredAfter:freshCustomer.empties_deposit_required===true, previous:depotDeposit,
                          empties:freshEmpties,rates:freshDepositRates,carry:carryForDeposit,agreement:draft.depositAgreement,
                        }));
                        if (!freshCustomer || freshTotal!==total ||
                            (combinedSelection && depotDeposit.state==="ready" && !freshCarryDeposit) ||
                            (freshCustomer.empties_deposit_required && freshEmpties.hasShortage && !owesThisSale && !freshCarryDeposit) ||
                            (owesThisSale && oweOffer(freshEmpties)!==draft.oweEmptiesKey))
                          throw new Error("The price or empty returns changed. Review the extra crate sale again.");
                      }
                      if (cashChange) {
                        const freshCustomer = fresh.customers.find((item) => item.id === customerForReview);
                        const freshTotal = exactPricing
                          ? Number(exactDraftQuote(lines,fresh.products,exactPriceVersion).totalKobo)/100
                          : saleTotal(lines, fresh.products);
                        if (!freshCustomer || freshTotal !== total ||
                            (freshCustomer.empties_deposit_required && freshEmpties.hasShortage)) {
                          throw new Error("The price or deposit changed. Check this sale again before giving back change.");
                        }
                      }
                      const moved = await sales.enterReview(draft, {
                        lines,
                        ...(cashChange ? { returnedCashSaleTotal: cashChange.salePaid } : {}),
                        businessDate:
                          draft.businessDate ||
                          new Date().toLocaleDateString("sv-SE"),
                      });
                      if (!moved) {
                        if (reviewIsCurrent()) setMessage("Could not open Review. The active sale may have changed in another tab, or this device could not save the step. Check the currently open or paused sale before retrying.");
                        else clearOwnProgress();
                        return;
                      }
                      clearOwnProgress();
                    } catch (e) {
                      if (reviewIsCurrent()) setMessage(
                        e instanceof Error
                          ? e.message
                          : "Check this sale and try again.",
                      );
                      else clearOwnProgress();
                    }
                  } finally {
                    reviewBusyRef.current = false;
                    setReviewBusy(false);
                  }
                })();
              }}
            >
              {reviewBusy
                ? "Checking sale…"
                : extraEmptiesCombinationIssue ? "Check crate and return choices"
                : paymentIssue ? (paymentIssue.target === "sale-method" ? "Choose payment method" : "Fix payment details to continue")
                : creditToday !== null ? `Review · Pay later ${formatNaira(creditToday)}`
                : scope.kind==="depot" ? collectTotal===null ? "Review sale"
                    : `Review · Collect ${formatNaira(collectTotal)}`
                : paymentBreakdown && paymentBreakdown.collectNow > 0
                  ? draft.paymentMode === "split"
                    ? `Review · Received ${formatNaira(paymentBreakdown.collectNow)}`
                    : `Review · Collect ${formatNaira(paymentBreakdown.collectNow)}`
                  : "Review sale · pay later"}
            </button>
            </div>
            </div>
          </>
        )}
        {step === "review" && (
          <>
            <section aria-label="Sale overview" className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Final review</p>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="min-w-0 break-words text-lg font-bold text-stone-950">{customer?.name ?? "Customer"}</h2>
                <p className="text-2xl font-bold tabular-nums text-stone-950">{reviewTotal === undefined ? "Check drinks" : formatNaira(reviewTotal)}</p>
              </div>
              <p className="mt-1 text-sm text-stone-600">{draft.lines.length} {draft.lines.length === 1 ? "drink" : "drinks"} · Check amounts and empty returns below before saving.</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-stone-600">
                <span>Sale date: {draft.businessDate}</span>
                <details>
                  <summary className="cursor-pointer font-semibold text-emerald-800 underline underline-offset-4">Change date</summary>
                  <label className="mt-2 block" htmlFor="sale-date">Business date</label>
                  <input id="sale-date" type="date" disabled={saveUncertain} value={draft.businessDate} onChange={(e) => update({ businessDate: e.target.value })} />
                </details>
              </div>
            </section>

            <section aria-labelledby="review-drinks">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="review-drinks" className="text-xl font-bold text-stone-950">
                  Drinks · {draft.lines.length}
                </h2>
                {!saveUncertain && (
                  <button type="button" className="secondary gap-2 px-3 text-sm" onClick={() => update({ step: "drinks" })}>
                    <SaleIcon name="edit" className="h-4 w-4" /> Edit drinks
                  </button>
                )}
              </div>
              <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white px-3 sm:px-4">
                {draft.lines.map((line) => {
                  const p = catalog.products.find((item) => item.id === line.productId);
                  const packaging = emptiesReview?.lines.find(
                    (item) => item.productId === line.productId,
                  );
                  try {
                    const amount = (roundPerLine ? formatWholeNaira : formatNaira)(reviewedExact
                      ? Number(reviewedExact.lines.find(item=>item.productId===line.productId)!.lineKobo)/100
                      : reviewedLineTotal(line));
                    return (
                      <li key={line.productId} className="flex min-w-0 items-start gap-3 py-3">
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-stone-50 sm:h-20 sm:w-20">
                          {p ? <ProductImage src={p.image_url} name={p.name} /> : <span className="block p-2 text-xs">No photo</span>}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-semibold text-stone-950">{p ? p.name + " " + (p.size ?? "") : "Drink unavailable"}</p>
                          <p className="mt-1 text-sm text-stone-600">{salePriceUnitLabel(line.quantity)} · {line.loosePriceMode === "retail" ? "Wholesale crates + retail bottles" : confirmedSaleLineMode(line) === "wholesale" ? "Wholesale" : confirmedSaleLineMode(line) === "retail" ? "Retail" : "Confirm pricing"}</p>
                          {packaging && (packaging.cratesOwed > 0 || packaging.bottlesOwed > 0) && (
                            <p className="mt-2 text-sm font-medium text-amber-900">{missingEmptiesMessage(packaging, p?.name ?? "Drink")}</p>
                          )}
                          <p className="mt-1 text-base font-bold tabular-nums text-stone-950">{amount}</p>
                        </div>
                      </li>
                    );
                  } catch (e) {
                    return <li role="alert" key={line.productId} className="py-3 text-red-800">{(e as Error).message}</li>;
                  }
                })}
              </ul>
            </section>

            {hasBareCrateIntent && <section aria-labelledby="review-bare-crates-title" className="rounded-xl border border-stone-200 bg-white p-4">
              <h2 id="review-bare-crates-title" className="font-bold text-stone-950">Extra empty crates owed</h2>
              {selectedBareCrates && <ul className="mt-2 space-y-1 text-sm">
                {selectedBareCrates.map(row=><li key={row.crateTypeId}>
                  {row.quantity} × {bareCrateStock?.find(crate=>crate.crateTypeId===row.crateTypeId)?.name ?? row.family} · {row.pocketCount} pockets
                </li>)}
              </ul>}
              <p className="mt-2 text-xs text-stone-600">These are separate from the crates holding drinks.</p>
              {!saveUncertain && <>
                {bareCrateIssue && <p role="alert" className="mt-2 text-sm font-medium text-amber-950">{bareCrateIssue}</p>}
                <button type="button" className="secondary mt-2 min-h-11 px-3 text-sm" onClick={()=>update({step:cratePickerStep})}>Edit extra empty crates</button>
              </>}
            </section>}
            {emptiesReview && (
              <section aria-labelledby="sale-review-empty-returns" className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="sale-review-empty-returns" className="font-bold text-stone-950">Empty crates and empty bottles</h2>
                  {!saveUncertain && emptiesReview.lines.some((line) => line.cratesOut > 0 || line.bottlesOut > 0) && (
                    <button type="button" className="secondary min-h-11 px-3 text-sm" onClick={() => update({ step: "empties" })}>
                      Edit empty returns
                    </button>
                  )}
                </div>
                {(() => {
                  const cratesOwed = emptiesReview.lines.reduce((sum, line) => sum + line.cratesOwed, 0);
                  const bottlesOwed = emptiesReview.lines.reduce((sum, line) => sum + line.bottlesOwed, 0);
                  const needed = emptiesReview.lines.some((line) => line.cratesOut > 0 || line.bottlesOut > 0);
                  if (!needed) return <p className="mt-2 text-sm text-stone-700">No empty crates or empty bottles required for this sale.</p>;
                  if (emptiesNeedConfirmation) {
                    return <p role="alert" className="mt-2 text-sm font-semibold text-amber-950">The empty crate or empty bottle requirements changed. Confirm what came back before saving.</p>;
                  }
                  return cratesOwed || bottlesOwed
                    ? <p className="mt-2 text-sm font-semibold text-amber-950">
                        After this sale, the customer will still owe {cratesOwed} {cratesOwed === 1 ? "empty crate" : "empty crates"} and {bottlesOwed} {bottlesOwed === 1 ? "empty bottle" : "empty bottles"} from these drinks.
                      </p>
                    : <p className="mt-2 text-sm font-semibold text-emerald-900">All expected empty crates and empty bottles accounted for. This sale adds no new empties owed.</p>;
                })()}
                <p className="mt-2 text-xs text-stone-600">This is only for today&apos;s sale. Any older empty returns owed remain on the customer account. No records change until Save Sale.</p>
              </section>
            )}
            {emptiesNeedConfirmation && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><p className="font-semibold text-amber-950">Empty crates and empty bottles need confirmation.</p><p className="mt-1 text-amber-950">Check the empty crates and empty bottles expected before saving.</p><button type="button" className="quiet-link mt-2" onClick={() => update({ step: "empties" })}>Confirm empty returns</button></div>}
            {emptiesReview && hasUnresolvedExtraEmpties(emptiesReview, draft.extraEmpties) && <div role="alert" className="rounded-lg bg-amber-50 p-3"><p>Some different empty crates or empty bottles still need a decision.</p><button type="button" className="quiet-link" onClick={() => update({ step: "empties" })}>Check different empty returns</button></div>}
            {!saveUncertain && looseRateCombinationIssue && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm"><p>{looseRateCombinationIssue}</p><button type="button" className="quiet-link mt-2" onClick={()=>update({step:"drinks"})}>Review drink prices</button></div>}
            {!saveUncertain && extraEmptiesCombinationIssue && (
              <div id="sale-extra-empties-combination-issue" role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <p className="font-semibold">{extraEmptiesCombinationIssue.message}</p>
                <p className="mt-1">Keep the actual choices. If both happened, pause the sale and record the extra return separately from the customer’s page.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="secondary min-h-11 px-3" onClick={()=>update({step:"empties"})}>Edit empty returns</button>
                  <button type="button" className="secondary min-h-11 px-3" onClick={()=>update({step:draft.issuedCrate!==undefined?"payment":cratePickerStep})}>Edit outgoing crate</button>
                </div>
              </div>
            )}
            {draft.extraEmpties && draft.extraEmpties.length > 0 && (
              <section aria-label="Extra empties on this sale" className="space-y-1.5 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm text-stone-800">
                <h3 className="font-bold text-stone-950">Extra empties returned</h3>
                {draft.extraEmpties.map((entry, index) => (
                  <p key={`extra-review-${index}`}>{formatExtraEmptyDecision(entry, new Map(catalog.crateTypes.map(crate => [crate.id, crate.name])))}</p>
                ))}
              </section>
            )}
            {emptiesReview?.decisions.map((choice, index) => <p key={`empty-choice-${index}`} className="rounded-lg bg-amber-50 p-3 text-sm">{catalog.products.find(product => product.id === choice.productId)?.name} · {choice.quantity} {choice.kind === "crate" ? catalog.crateTypes.find(crate => crate.id === choice.returnedType)?.name : choice.returnedType} {choice.kind === "crate" ? "empty crates" : "empty bottles"}: {choice.decision === "hold" ? "held for customer; not added to empty stock; correct type is still owed" : "accepted for this sale; returned type will go into empty stock when saved and reduce empties owed today"}.</p>)}
            {emptiesReview?.swaps.map((swap) => {
              const from = catalog.crateTypes.find(
                (crate) => crate.id === swap.returnedCrateTypeId,
              );
              const to = catalog.crateTypes.find(
                (crate) => crate.id === swap.owedCrateTypeId,
              );
              return (
                <p
                  className="text-sm text-stone-600"
                  key={`${swap.owedCrateTypeId}:${swap.returnedCrateTypeId}`}
                >
                  Empty crate replacement: {swap.quantity} {from?.name ?? "returned empty crate"} for{" "}
                  {to?.name ?? "expected empty crate"}
                </p>
              );
            })}

            <dl className="rounded-xl border border-stone-200 bg-white px-4">
              {reviewedExact&&reviewedExact.roundingKobo!=="0"&&
                <div className="flex justify-between gap-3 border-b border-stone-200 py-3">
                  <dt>Rounding</dt><dd>+{formatNaira(Number(reviewedExact.roundingKobo)/100)}</dd>
                </div>}
              <div className="flex justify-between gap-3 border-b border-stone-200 py-3">
                <dt>Sale total</dt>
                <dd className="font-semibold">{reviewTotal === undefined ? "Check drinks" : formatNaira(reviewTotal)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-b border-stone-200 py-3">
                <dt>Paid toward today&apos;s sale</dt>
                <dd className="font-semibold">{formatNaira(Number(draft.paid))}</dd>
              </div>
              {reviewRemaining !== null && (!walkIn || reviewRemaining === 0) && (
                <div className={`flex justify-between gap-3 border-b border-stone-200 py-3 ${reviewRemaining > 0 ? "text-amber-950" : ""}`}>
                  <dt className="font-semibold">Still owed on this sale</dt>
                  <dd className="text-right">
                    <span className="block font-bold tabular-nums">{formatNaira(reviewRemaining)}</span>
                    {reviewRemaining > 0 && !runtime.readOnly && <button type="button" className="quiet-link mt-1 min-h-11" onClick={() => update({ step: "payment" })}>Edit amount received</button>}
                  </dd>
                </div>
              )}
              {Number(draft.oldDebtPaid) > 0 && (
                <div className="flex justify-between gap-3 border-b border-stone-200 py-3">
                  <dt>Paid toward previous debt</dt>
                  <dd className="font-semibold">{formatNaira(Number(draft.oldDebtPaid))}</dd>
                </div>
              )}
              {Number(draft.paid) + Number(draft.oldDebtPaid) > 0 && (
                <>
                  <div className="flex justify-between gap-3 border-b border-stone-200 py-3">
                    <dt>Method</dt>
                    <dd className="font-semibold">{draft.paymentMode === "multi" ? "Multiple methods" : draft.paymentMode === "split" ? "Cash + Transfer" : ({ cash: "Cash", transfer: "Bank transfer", pos: "POS" }[draft.paymentMethod as "cash" | "transfer" | "pos"] ?? "Choose a method")}</dd>
                  </div>
                  {(draft.paymentMode === "multi" ? multiLegsPreview : splitLegsPreview)?.map((leg) => (
                    <div key={leg.method} className="flex justify-between gap-3 border-b border-stone-200 py-2 text-sm">
                      <dt>{leg.method === "cash" ? "Cash received" : leg.method === "pos" ? "POS received" : "Transfer received"}</dt>
                      <dd className="font-semibold">{formatNaira(issuedChange ? Number(issuedChange.received[leg.method]) : leg.amount)}</dd>
                    </div>
                  ))}
                </>
              )}
              <div className="flex justify-between gap-3 py-3 text-lg font-semibold">
                <dt>Total to collect now</dt>
                <dd>{reviewTotal === undefined ? "Check drinks"
                  : scope.kind==="depot" ? collectTotal===null?"Check payment and deposit":formatNaira(collectTotal)
                  : oldDebtAmount === null && Number(draft.oldDebtPaid) !== 0 ? "Check balances" : formatNaira(Number(draft.paid) + Number(draft.oldDebtPaid))}</dd>
              </div>
            </dl>
            {paymentBreakdown && oldDebtAmount !== null && (
              <div className={paymentBreakdown.totalOwedAfter > 0 ? "rounded-xl border border-amber-200 bg-amber-50 p-4" : "rounded-xl border border-emerald-200 bg-emerald-50 p-4"}>
                <p className={paymentBreakdown.totalOwedAfter > 0 ? "text-sm font-semibold text-amber-950" : "text-sm font-semibold text-emerald-950"}>
                  {paymentBreakdown.totalOwedAfter > 0 ? "Customer will still owe" : "No balance owed after this sale"}
                </p>
                <p className={paymentBreakdown.totalOwedAfter > 0 ? "mt-1 text-2xl font-bold tabular-nums text-amber-950" : "mt-1 text-2xl font-bold tabular-nums text-emerald-950"}>{formatNaira(paymentBreakdown.totalOwedAfter)}</p>
                {paymentBreakdown.totalOwedAfter > 0 && <p className="mt-1 text-xs text-amber-950">Includes unpaid previous debt and any unpaid amount from this sale.</p>}
              </div>
            )}
            {scope.kind==="depot"&&<section className="rounded-xl border border-stone-200 p-3" aria-label="Collection breakdown">
              {issuedChange&&pickedExtraCrate&&<div className="space-y-1">
                <p>Empty crate taken: <strong>1 × {pickedExtraCrate.name}</strong></p>
                <p>Change we still owe: <strong>{formatNaira(issuedChange.changeOwed)}</strong></p>
                <p>No deposit or old-debt payment.</p>
              </div>}
              {agreementCanUse && emptiesReview && (emptiesReview.hasShortage||combinedSelection) && !saveUncertain && <DepositAgreementChoice
                key={activeId+(combinedSelection?":carry":"")} value={draft.depositAgreement===undefined&&combinedSelection?STANDARD_CARRY_DEPOSIT:draft.depositAgreement} perPieceOnly={combinedSelection} onChange={agreement=>{update({depositAgreement:agreement});setCheckedDepotDeposit(null);}}
                standardAmount={(()=>{const quote=checkoutDeposit(true,emptiesReview,depositRates,expectedAgreement?{pricing:"fixed",refundPolicy:expectedAgreement.refundPolicy}:undefined,carryForDeposit);return quote.state==="ready"?quote.amount:null;})()}
                />}
              {combinedAgreementMissing && <div role="status" className="space-y-2 text-sm">
                <p>Choose the normal deposit or enter your own amount above.</p>
                <button type="button" className="secondary min-h-11" onClick={()=>{update({depositAgreement:STANDARD_CARRY_DEPOSIT});setCheckedDepotDeposit(null);}}>Use normal deposit</button>
              </div>}
              {agreementHeld && !agreementCanUse && <div role="alert" className="space-y-2 text-sm text-amber-900">
                <p>This deposit can’t be used for this sale. Check the empties and payment, or pause the sale.</p>
                {!saveUncertain && <button type="button" className="quiet-link" onClick={()=>{update({depositAgreement:undefined});setCheckedDepotDeposit(null);}}>Use normal deposit instead</button>}
              </div>}
              {depotDeposit.state==="ready"&&<p>Refundable deposit: <strong>{formatNaira(depotDeposit.amount)}</strong></p>}
              {depotDeposit.state==="blocked"&&<p className="mt-1 text-sm text-amber-900">Check the deposit before saving the sale.</p>}
              {depotDeposit.state==="ready"&&!oneOffPaymentBlocked&&!runtime.readOnly&&!saveUncertain&&<div className="mt-3 space-y-2">
                <label>How was the deposit paid?
                  <select value={depotDepositMethod} onChange={event=>{
                    const method=event.target.value;
                    setDepotDepositMethod(isDrinkMethod(method)?method:"");setCheckedDepotDeposit(null);
                  }}>
                    <option value="">Choose a method</option><option value="cash">Cash</option><option value="transfer">Bank transfer</option><option value="pos">POS</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" disabled={!depositConfirmationKey} checked={Boolean(confirmedDeposit)}
                    onChange={event=>setCheckedDepotDeposit(event.target.checked?depositConfirmationKey:null)}/>
                  I collected the {formatNaira(depotDeposit.amount)} deposit
                </label>
              </div>}
            </section>}
            {oldDebtAmount === null && !saveUncertain && (
              <p role="status" className="text-sm text-stone-600">Checking the customer&apos;s previous balance. Any amount still owed will be confirmed when saving.</p>
            )}
            {debtErrorMessage && <p role="alert" className="text-sm text-amber-900">{debtErrorMessage}</p>}
            <div className="sale-sticky-actions sticky z-10 -mx-4 border-t border-stone-200 bg-background/95 px-4 pb-3 pt-3 shadow-[0_-6px_18px_rgba(0,0,0,0.04)] backdrop-blur-sm sm:mx-0 sm:px-0 sm:shadow-none">
              {!saveUncertain && visibleMessage && !isSaleReviewProgressMessage(visibleMessage) &&
                <div className="mb-2"><SaleFeedback title="Check before saving"><p>{visibleMessage}</p></SaleFeedback></div>}
              {walkInBlocked && <p role="status" className="text-sm text-amber-900">{walkInPaymentMessage}</p>}
              {!saveUncertain && oneOffPaymentBlocked && (
                <p role="status" className="mb-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                  The empties choice on this sale cannot be saved with split payment or a payment toward old debt yet. Keep the real payment amounts and pause the sale.
                </p>
              )}
              {reviewSaveBlocker && reviewSaveBlocker !== "pending" && (
                <p role="status" id="sale-save-blocker" className="mb-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                  {reviewSaveGuidance[reviewSaveBlocker]}
                </p>
              )}
              {creditToday !== null && !finalSaveConfirmed && (
                <p role="status" className="mb-2 rounded-lg bg-amber-50 p-3 text-sm font-semibold text-amber-950">
                  No payment for today&apos;s drinks. Saving adds {formatNaira(creditToday)} to {customer?.name}&apos;s balance.
                </p>
              )}
              {!saveUncertain && finalSaveConfirmed && (
                <div role="status" aria-live="polite" aria-label="Confirm saving sale" className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <p ref={savePromptRef} tabIndex={-1} className="font-bold text-emerald-950">{creditToday !== null ? "Save as credit?" : "Save this sale?"}</p>
                  <p className="mt-1 text-sm text-emerald-950">{customer?.name} · {reviewTotal === undefined ? "Check total" : formatNaira(reviewTotal)} sale · Collect {scope.kind==="shop"?formatNaira(Number(draft.paid)+Number(draft.oldDebtPaid)):collectTotal===null?"Check payment and deposit":formatNaira(collectTotal)}</p>
                  <p className="mt-1 text-xs text-stone-700">{creditToday !== null
                    ? `No payment for today's drinks. Add ${formatNaira(creditToday)} to the customer's balance and deduct the drinks from stock.`
                    : "Confirm to update stock, payment and customer balance."}</p>
                </div>
              )}
              {!saveUncertain && finalSaveConfirmed && saveOrCheckControl}
              {!saveUncertain && (
                <>
                  {!runtime.readOnly && <button
                    type="button"
                    className={finalSaveConfirmed ? "secondary mt-2 w-full" : "primary w-full"}
                    disabled={reviewSaveBlocked}
                    aria-describedby={extraEmptiesCombinationIssue ? "sale-extra-empties-combination-issue" : reviewSaveBlocker && reviewSaveBlocker !== "pending" ? "sale-save-blocker" : undefined}
                    onClick={() => setConfirmedSaveKey(finalSaveConfirmed ? null : saveConfirmationKey)}
                  >
                    {finalSaveConfirmed ? "Check again" : creditToday !== null ? "Continue as credit sale" : "Continue to save"}
                  </button>}
                  <button type="button" className="depot-flow-control mt-1 flex w-full justify-center" onClick={() => update({ step: "payment" })}>
                    ← Edit payment
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </fieldset>
    </>
  );
}
