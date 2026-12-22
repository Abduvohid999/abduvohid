"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { loadStripe } from "@stripe/stripe-js";
import { Elements } from "@stripe/react-stripe-js";
import {
  ArrowDownWideNarrow,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Download,
  FileCheck2,
  Filter,
  Gauge,
  Handshake,
  LoaderCircle,
  LockKeyhole,
  MapPin,
  Menu,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  Truck,
  UsersRound,
  WalletCards,
  X,
  Zap,
} from "lucide-react";
import type { CarrierSnapshot, LookupType } from "@/lib/fmcsa";
import { formatAge, formatDate, formatMoney } from "@/lib/format";
import PaymentForm from "@/app/payment-form";

export type VerificationStatus = "pending" | "verified" | "flagged" | "offline";
export type AvailabilityStatus = "available" | "reserved" | "sold";
export type AuthorityType = "Broker" | "Carrier" | "Property";

export type MarketplaceListing = {
  id: string;
  slug: string;
  ownerUserId: string | null;
  companyName: string;
  title: string;
  description: string;
  mcNumber: string;
  dotNumber: string;
  authorityType: AuthorityType;
  status: AvailabilityStatus;
  verificationStatus: VerificationStatus;
  verificationNote: string;
  authorityAgeMonths: number;
  authorityGrantedAt: string | Date | null;
  safetyRating: string;
  powerUnits: number;
  drivers: number;
  insuranceActive: boolean;
  outOfService: boolean;
  state: string;
  region: string;
  priceCents: number;
  featured: boolean;
  boostTier: string | null;
  boostExpiresAt: string | Date | null;
  reservationExpiresAt: string | Date | null;
  isDemo: boolean;
  createdAt: string | Date;
  updatedAt: string | Date;
};

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  : null;

type SessionUser = { id: string; name: string; email: string; role: "admin" | "broker" | "reviewer" | "user" };
type AuthMode = "login" | "register" | "bootstrap";
type ToastData = { message: string; tone: "success" | "error" | "info" };
type ReportData = Partial<CarrierSnapshot> & { verificationStatus?: VerificationStatus | string; error?: string };
type BoostTierChoice = { key: "spotlight" | "topRow" | "verifiedHero"; name: string; priceCents: number; durationDays: number; description: string };

const boostChoices: BoostTierChoice[] = [
  { key: "spotlight", name: "Spotlight 24h", priceCents: 3900, durationDays: 1, description: "A bright, short-run placement for a timely deal." },
  { key: "topRow", name: "Top Row 7d", priceCents: 12900, durationDays: 7, description: "Pin your authority at the front of the marketplace for a week." },
  { key: "verifiedHero", name: "Verified Hero 30d", priceCents: 34900, durationDays: 30, description: "A month of premium placement for live-verified authority." },
];

const statusCopy: Record<string, { label: string; icon: typeof ShieldCheck; className: string }> = {
  verified: { label: "FMCSA verified", icon: ShieldCheck, className: "status-verified" },
  pending: { label: "Review pending", icon: ShieldQuestion, className: "status-pending" },
  flagged: { label: "Flagged for review", icon: ShieldAlert, className: "status-flagged" },
  offline: { label: "FMCSA offline", icon: CircleHelp, className: "status-offline" },
};

function isBoostActive(listing: MarketplaceListing) {
  return Boolean(listing.featured && listing.boostExpiresAt && new Date(listing.boostExpiresAt).getTime() > Date.now());
}

function verificationStatus(value: string) {
  return statusCopy[value] ?? statusCopy.pending;
}

function StatusPill({ status, compact = false }: { status: string; compact?: boolean }) {
  const item = verificationStatus(status);
  const Icon = item.icon;
  return (
    <span className={`status-pill ${item.className} ${compact ? "status-pill-compact" : ""}`}>
      <Icon size={compact ? 13 : 14} strokeWidth={2.2} />
      {item.label}
    </span>
  );
}

function AvailabilityPill({ status }: { status: AvailabilityStatus }) {
  const configs: Record<AvailabilityStatus, { label: string; color: string }> = {
    available: { label: "Available", color: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
    reserved: { label: "Reserved", color: "bg-amber-50 text-amber-700 ring-amber-200" },
    sold: { label: "Sold", color: "bg-slate-100 text-slate-600 ring-slate-200" },
  };
  const config = configs[status];
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] ring-1 ring-inset ${config.color}`}>
      {config.label}
    </span>
  );
}

function Modal({
  children,
  onClose,
  title,
  size = "max-w-xl",
}: {
  children: React.ReactNode;
  onClose: () => void;
  title: string;
  size?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="modal-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.18 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal-surface ${size}`}
        initial={{ opacity: 0, y: reduced ? 0 : 18, scale: reduced ? 1 : 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: reduced ? 0 : 12, scale: reduced ? 1 : 0.99 }}
        transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.section>
    </motion.div>
  );
}

function MarketplaceCard({
  listing,
  index,
  onOpen,
  onOffer,
  onBoost,
}: {
  listing: MarketplaceListing;
  index: number;
  onOpen: (listing: MarketplaceListing) => void;
  onOffer: (listing: MarketplaceListing) => void;
  onBoost: (listing: MarketplaceListing) => void;
}) {
  const reduced = useReducedMotion();
  const boosted = isBoostActive(listing);
  return (
    <motion.article
      layout={!reduced}
      initial={reduced ? false : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: reduced ? 0 : 0.26, delay: reduced ? 0 : Math.min(index * 0.035, 0.2) }}
      onClick={() => onOpen(listing)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onOpen(listing);
      }}
      tabIndex={0}
      className={`market-card group relative cursor-pointer overflow-hidden rounded-[22px] border bg-white text-left transition duration-300 hover:-translate-y-1 hover:border-orange-200 hover:shadow-[0_24px_65px_rgba(24,36,45,0.11)] focus:outline-none focus:ring-2 focus:ring-orange-400 ${
        boosted ? "border-orange-200" : "border-slate-200/80"
      }`}
    >
      {boosted && <div className="boost-sheen" aria-hidden="true" />}
      <div className="relative p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className={`brand-stamp ${listing.authorityType === "Broker" ? "brand-stamp-amber" : ""}`}>
              <Building2 size={20} strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {listing.isDemo && <span className="preview-tag">PREVIEW</span>}
                {boosted && (
                  <span className="boost-tag">
                    <Sparkles size={11} />
                    {listing.boostTier === "spotlight" ? "SPOTLIGHT" : listing.boostTier === "topRow" ? "TOP ROW" : "HERO"}
                  </span>
                )}
                <span className="text-[10px] font-semibold uppercase tracking-[0.13em] text-slate-400">
                  {listing.authorityType} authority
                </span>
              </div>
              <h3 className="mt-1 truncate font-semibold tracking-[-0.02em] text-slate-900">
                {listing.companyName}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(listing);
            }}
            aria-label={`Open ${listing.companyName} details`}
            className="icon-button -mr-1 -mt-1"
          >
            <ArrowUpRight size={17} />
          </button>
        </div>

        <div className="mt-5 flex items-end justify-between gap-3">
          <div>
            <p className="eyebrow-muted">Asking price</p>
            <p className="mt-1 text-[29px] font-semibold leading-none tracking-[-0.055em] text-slate-950">
              {formatMoney(listing.priceCents)}
            </p>
          </div>
          <AvailabilityPill status={listing.status} />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl bg-[#f6f7f6] p-3.5">
          <div>
            <p className="eyebrow-muted">MC number</p>
            <p className="mt-1 font-mono text-[13px] font-semibold text-slate-800">{listing.mcNumber}</p>
          </div>
          <div>
            <p className="eyebrow-muted">USDOT number</p>
            <p className="mt-1 font-mono text-[13px] font-semibold text-slate-800">{listing.dotNumber}</p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 text-[12px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <MapPin size={13} className="text-slate-400" />
            {listing.region}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock3 size={13} className="text-slate-400" />
            {formatAge(listing.authorityAgeMonths)}
          </span>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
          <StatusPill status={listing.verificationStatus} compact />
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 transition group-hover:text-slate-900">
            View details <ArrowRight size={13} />
          </span>
        </div>
      </div>
      <div className="relative flex gap-2 border-t border-slate-100 bg-[#fbfcfb] px-5 py-3.5 sm:px-6">
        <button
          type="button"
          disabled={listing.isDemo || listing.status !== "available"}
          onClick={(event) => {
            event.stopPropagation();
            onOffer(listing);
          }}
          className="button-card-primary flex-1 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {listing.isDemo
            ? "Preview only"
            : listing.status === "available"
              ? "Make an offer"
              : listing.status === "reserved"
                ? "On hold"
                : "Sold"}
        </button>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onBoost(listing);
          }}
          className="button-card-secondary"
          aria-label={`Boost ${listing.companyName}`}
        >
          <Zap size={15} /> Boost
        </button>
      </div>
    </motion.article>
  );
}

function AuthDialog({
  mode: initialMode,
  onClose,
  onSuccess,
  notify,
}: {
  mode: AuthMode;
  onClose: () => void;
  onSuccess: (user: SessionUser) => void;
  notify: (message: string, tone?: ToastData["tone"]) => void;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [brokerInviteCode, setBrokerInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const action = mode === "bootstrap" ? "bootstrap" : mode;
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          name: name || undefined,
          email,
          password,
          brokerInviteCode: mode === "register" ? brokerInviteCode || undefined : undefined,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to sign in.");
      onSuccess(payload.user as SessionUser);
      notify(
        mode === "register"
          ? "Your Weundy workspace is ready."
          : mode === "bootstrap"
            ? "First administrator bootstrapped."
            : "Welcome back.",
        "success"
      );
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "register" ? "Create your account" : mode === "bootstrap" ? "First-run administrator" : "Welcome back";
  return (
    <Modal title={title} onClose={onClose} size="max-w-md">
      <div className="modal-header">
        <div>
          <span className="modal-kicker">
            <LockKeyhole size={13} /> SECURE WORKSPACE
          </span>
          <h2 className="modal-title">{title}</h2>
          <p className="modal-subtitle">Role-based access for buyers, brokers, reviewers, and administrators.</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <form onSubmit={submit} className="space-y-4 px-6 pb-6 sm:px-7">
        {mode !== "login" && (
          <Field label="Full name">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              minLength={2}
              maxLength={100}
              autoComplete="name"
              placeholder="Jordan Taylor"
            />
          </Field>
        )}
        <Field label="Email address">
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            maxLength={254}
            autoComplete="email"
            placeholder="you@company.com"
          />
        </Field>
        <Field label="Password">
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={12}
            maxLength={128}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder="At least 12 characters"
          />
        </Field>
        {mode === "register" && (
          <Field label="Broker invitation code" optional>
            <input
              value={brokerInviteCode}
              onChange={(event) => setBrokerInviteCode(event.target.value)}
              maxLength={200}
              autoComplete="off"
              placeholder="Optional · supplied by your admin"
            />
          </Field>
        )}
        {mode === "bootstrap" && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-5 text-amber-800">
            Use the exact <span className="font-semibold">BOOTSTRAP_ADMIN_EMAIL</span> and{" "}
            <span className="font-semibold">BOOTSTRAP_ADMIN_PASSWORD</span> configured on the server. Bootstrap closes
            permanently after the first admin is created.
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="button-primary w-full justify-center" type="submit" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle size={16} className="animate-spin" /> Securing your session…
            </>
          ) : (
            <>
              {mode === "register" ? "Create account" : mode === "bootstrap" ? "Bootstrap first admin" : "Sign in"}
              <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-6 py-4 text-xs text-slate-500 sm:px-7">
        {mode === "login" ? (
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setMode("register");
              setError("");
            }}
          >
            Create an account
          </button>
        ) : (
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setMode("login");
              setError("");
            }}
          >
            Back to sign in
          </button>
        )}
        {mode === "login" && (
          <button
            type="button"
            className="text-link-muted"
            onClick={() => {
              setMode("bootstrap");
              setError("");
            }}
          >
            First admin setup
          </button>
        )}
      </div>
    </Modal>
  );
}

function Field({ label, optional, children }: { label: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <label className="form-field">
      <span>
        {label}
        {optional && <span className="ml-1 font-normal text-slate-400">(optional)</span>}
      </span>
      {children}
    </label>
  );
}

function OfferDialog({
  listing,
  onClose,
  onSuccess,
  notify,
}: {
  listing: MarketplaceListing;
  onClose: () => void;
  onSuccess: (listing: MarketplaceListing, reserved: boolean) => void;
  notify: (message: string, tone?: ToastData["tone"]) => void;
}) {
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [offer, setOffer] = useState((listing.priceCents / 100).toString());
  const [message, setMessage] = useState("");
  const [reserve, setReserve] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: listing.id,
          buyerName,
          buyerEmail,
          offerDollars: Number(offer),
          message,
          reserve,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Offer could not be sent.");
      onSuccess(listing, reserve);
      notify(payload.message ?? "Offer submitted.", "success");
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Offer could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Make an offer" onClose={onClose} size="max-w-lg">
      <div className="modal-header">
        <div>
          <span className="modal-kicker">
            <Handshake size={14} /> PRIVATE BUYER REQUEST
          </span>
          <h2 className="modal-title">Make an offer</h2>
          <p className="modal-subtitle">
            {listing.companyName} <span className="font-mono">· MC {listing.mcNumber}</span>
          </p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <form onSubmit={submit} className="space-y-4 px-6 pb-6 sm:px-7">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your name">
            <input
              value={buyerName}
              onChange={(event) => setBuyerName(event.target.value)}
              required
              minLength={2}
              maxLength={100}
              placeholder="Jordan Taylor"
            />
          </Field>
          <Field label="Email address">
            <input
              type="email"
              value={buyerEmail}
              onChange={(event) => setBuyerEmail(event.target.value)}
              required
              maxLength={254}
              placeholder="you@company.com"
            />
          </Field>
        </div>
        <Field label="Your offer (USD)">
          <div className="input-with-prefix">
            <span>$</span>
            <input
              type="number"
              value={offer}
              onChange={(event) => setOffer(event.target.value)}
              required
              min="1"
              max="20000000"
              step="100"
            />
          </div>
        </Field>
        <Field label="A note for the listing team" optional>
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="Share your close timeline or due-diligence questions…"
          />
        </Field>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-[#f8f9f8] p-4">
          <input
            type="checkbox"
            checked={reserve}
            onChange={(event) => setReserve(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#e9893d]"
          />
          <span>
            <span className="block text-sm font-semibold text-slate-900">Request a 15-minute reservation</span>
            <span className="mt-1 block text-xs leading-5 text-slate-500">
              A temporary lock is applied only if the listing is still available. It expires automatically.
            </span>
          </span>
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || listing.isDemo}
          className="button-primary w-full justify-center"
        >
          {busy ? (
            <>
              <LoaderCircle size={16} className="animate-spin" /> Sending request…
            </>
          ) : (
            <>
              Submit private offer <ArrowRight size={16} />
            </>
          )}
        </button>
        <p className="text-center text-[11px] leading-5 text-slate-400">
          An offer is not a transfer or guarantee of operating authority. Complete independent FMCSA and legal due
          diligence.
        </p>
      </form>
    </Modal>
  );
}

function ListingDialog({
  listing,
  user,
  onClose,
  onOffer,
  onBoost,
  onVerify,
  onPrint,
}: {
  listing: MarketplaceListing;
  user: SessionUser | null;
  onClose: () => void;
  onOffer: (listing: MarketplaceListing) => void;
  onBoost: (listing: MarketplaceListing) => void;
  onVerify: (listing: MarketplaceListing, type: LookupType) => void;
  onPrint: () => void;
}) {
  const boosted = isBoostActive(listing);
  const canManage = user?.id === listing.ownerUserId || user?.role === "admin" || user?.role === "reviewer";
  return (
    <Modal title={`${listing.companyName} authority details`} onClose={onClose} size="max-w-3xl">
      <div className="modal-header border-b border-slate-100 pb-5">
        <div className="flex min-w-0 items-center gap-4">
          <div className="brand-stamp brand-stamp-large">
            <Building2 size={24} />
          </div>
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              {listing.isDemo && <span className="preview-tag">PREVIEW RECORD</span>}
              {boosted && (
                <span className="boost-tag">
                  <Sparkles size={11} /> PROMOTED
                </span>
              )}
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                {listing.authorityType} authority
              </span>
            </div>
            <h2 className="truncate text-[22px] font-semibold tracking-[-0.04em] text-slate-950">
              {listing.companyName}
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
              <MapPin size={13} />
              {listing.region}
            </p>
          </div>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <div className="grid gap-6 p-6 sm:p-7 lg:grid-cols-[1.25fr_0.75fr]">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={listing.verificationStatus} />
            <AvailabilityPill status={listing.status} />
          </div>
          <p className="text-sm leading-7 text-slate-600">{listing.description}</p>
          <div className="grid grid-cols-2 gap-3">
            <Metric label="MC number" value={listing.mcNumber} icon={<FileCheck2 size={15} />} mono />
            <Metric label="USDOT number" value={listing.dotNumber} icon={<FileCheck2 size={15} />} mono />
            <Metric label="Authority age" value={formatAge(listing.authorityAgeMonths)} icon={<Clock3 size={15} />} />
            <Metric label="Safety rating" value={listing.safetyRating || "Not rated"} icon={<Shield size={15} />} />
            <Metric
              label="Power units"
              value={listing.powerUnits ? String(listing.powerUnits) : "Not reported"}
              icon={<Truck size={15} />}
            />
            <Metric
              label="Drivers"
              value={listing.drivers ? String(listing.drivers) : "Not reported"}
              icon={<UsersRound size={15} />}
            />
            <Metric
              label="Insurance / BIPD"
              value={
                listing.verificationStatus === "verified"
                  ? listing.insuranceActive
                    ? "On file"
                    : "Not on file"
                  : "Not verified"
              }
              icon={<ShieldCheck size={15} />}
            />
            <Metric
              label="Out-of-service"
              value={
                listing.verificationStatus === "verified"
                  ? listing.outOfService
                    ? "Review flag"
                    : "No flag returned"
                  : "Not verified"
              }
              icon={<Gauge size={15} />}
            />
          </div>
          <div
            className={`rounded-2xl border p-4 ${
              listing.isDemo ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-[#f7f8f7]"
            }`}
          >
            <div className="flex items-start gap-3">
              <ShieldQuestion
                size={17}
                className={listing.isDemo ? "mt-0.5 text-amber-700" : "mt-0.5 text-slate-500"}
              />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {listing.isDemo ? "Illustrative preview listing" : "Verification is time-sensitive"}
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-600">
                  {listing.isDemo
                    ? "This sample record is not real inventory. Offers and paid boosts are disabled until it is replaced with live, reviewed carrier data."
                    : listing.verificationNote}{" "}
                  Always confirm authority, insurance, ownership, liens, and transfer requirements directly with FMCSA
                  and qualified counsel.
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onVerify(listing, "mc")} className="button-secondary">
              <RefreshCw size={14} /> Check MC live
            </button>
            <button type="button" onClick={() => onVerify(listing, "dot")} className="button-secondary">
              <RefreshCw size={14} /> Check USDOT live
            </button>
          </div>
        </div>
        <aside className="flex flex-col rounded-[20px] border border-slate-200 bg-[#f8f9f8] p-5">
          <p className="eyebrow-muted">Current asking price</p>
          <p className="mt-2 text-[34px] font-semibold leading-none tracking-[-0.06em] text-slate-950">
            {formatMoney(listing.priceCents)}
          </p>
          <div className="my-5 h-px bg-slate-200" />
          <p className="eyebrow-muted">Listed</p>
          <p className="mt-1 text-sm font-medium text-slate-700">{formatDate(listing.createdAt)}</p>
          {boosted && (
            <p className="mt-4 rounded-xl bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-800">
              {listing.boostTier} through {formatDate(listing.boostExpiresAt)}
            </p>
          )}
          <div className="mt-auto space-y-2 pt-7">
            {listing.isDemo ? (
              <button type="button" disabled className="button-primary w-full justify-center opacity-55">
                Preview only · no transaction
              </button>
            ) : (
              listing.status === "available" && (
                <button type="button" onClick={() => onOffer(listing)} className="button-primary w-full justify-center">
                  Make a private offer <ArrowRight size={15} />
                </button>
              )
            )}
            {!listing.isDemo && canManage && (
              <button type="button" onClick={() => onBoost(listing)} className="button-secondary w-full justify-center">
                <Zap size={15} /> Promote this listing
              </button>
            )}
            <button type="button" onClick={onPrint} className="button-secondary w-full justify-center">
              <Download size={14} /> Print deal summary
            </button>
          </div>
        </aside>
      </div>
    </Modal>
  );
}

function Metric({
  label,
  value,
  icon,
  mono = false,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5">
      <div className="flex items-center gap-1.5 text-slate-400">
        {icon}
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em]">{label}</span>
      </div>
      <p className={`mt-2 truncate text-[13px] font-semibold text-slate-800 ${mono ? "font-mono" : ""}`}>{value}</p>
    </div>
  );
}

function ReportDialog({ report, onClose }: { report: ReportData; onClose: () => void }) {
  const status = report.verificationStatus ?? "offline";
  const rows: Array<[string, string]> = [
    ["Carrier / legal name", report.carrierName ?? report.legalName ?? "Not returned"],
    ["USDOT number", report.dotNumber ?? "Not returned"],
    ["MC number", report.mcNumber ?? "Not returned"],
    ["Operating status", report.operatingStatus ?? "Not returned"],
    ["Authority status", report.authorityStatus ?? "Not returned"],
    ["Authority age", report.authorityAgeMonths != null ? formatAge(report.authorityAgeMonths) : "Not returned"],
    ["Safety rating", report.safetyRating ?? "Not returned"],
    ["Power units / drivers", `${report.powerUnits ?? "—"} / ${report.drivers ?? "—"}`],
    ["BIPD on file", report.bipdInsuranceOnFile == null ? "Not returned" : report.bipdInsuranceOnFile ? "Yes" : "No"],
    ["Out-of-service", report.outOfService == null ? "Not returned" : report.outOfService ? "Flag returned" : "No flag returned"],
  ];
  return (
    <Modal title="FMCSA verification report" onClose={onClose} size="max-w-2xl">
      <div className="modal-header">
        <div>
          <span className="modal-kicker">
            <ShieldCheck size={14} /> LIVE CARRIER SNAPSHOT
          </span>
          <h2 className="modal-title">FMCSA verification</h2>
          <p className="modal-subtitle">
            {report.lookupType?.toUpperCase()} {report.lookupNumber ?? ""} · {report.source ?? "FMCSA QCMobile"}
          </p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <div className="space-y-5 p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusPill status={status} />
          <span className="text-xs text-slate-400">Checked {formatDate(report.checkedAt)}</span>
        </div>
        {report.error && <p className="form-error">{report.error}</p>}
        {report.notes?.length ? (
          <div className="rounded-2xl border border-slate-200 bg-[#f7f8f7] p-4">
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-slate-500">Verification notes</p>
            <ul className="mt-2 space-y-1.5">
              {report.notes.map((note, index) => (
                <li key={index} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-orange-400" />
                  {note}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="grid gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div className="bg-white px-4 py-3" key={label}>
              <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">{label}</p>
              <p className="mt-1 break-words text-sm font-medium text-slate-800">{value}</p>
            </div>
          ))}
        </div>
        <p className="text-[11px] leading-5 text-slate-400">
          Data provided by FMCSA QCMobile when configured. Status is a point-in-time screening result, not legal,
          insurance, ownership, or transfer advice.
        </p>
      </div>
    </Modal>
  );
}

function PublishDialog({
  user,
  onClose,
  onPublished,
  notify,
}: {
  user: SessionUser;
  onClose: () => void;
  onPublished: (listing: MarketplaceListing) => void;
  notify: (message: string, tone?: ToastData["tone"]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manualReview, setManualReview] = useState(false);
  const canReview = user.role === "admin" || user.role === "reviewer";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const formData = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/listings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: formData.get("companyName"),
          description: formData.get("description"),
          mcNumber: formData.get("mcNumber"),
          dotNumber: formData.get("dotNumber"),
          authorityType: formData.get("authorityType"),
          priceDollars: Number(formData.get("priceDollars")),
          state: formData.get("state"),
          region: formData.get("region"),
          manualReview,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to publish listing.");
      onPublished(payload.listing as MarketplaceListing);
      notify("Listing created and verification result recorded.", "success");
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to publish listing.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="List an authority" onClose={onClose} size="max-w-2xl">
      <div className="modal-header">
        <div>
          <span className="modal-kicker">
            <Building2 size={14} /> SELLER WORKSPACE
          </span>
          <h2 className="modal-title">List an authority</h2>
          <p className="modal-subtitle">MC and USDOT are checked server-side before publication.</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <form onSubmit={submit} className="space-y-4 px-6 pb-6 sm:px-7">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name">
            <input name="companyName" required minLength={2} maxLength={140} placeholder="Your carrier or brokerage" />
          </Field>
          <Field label="Authority type">
            <select name="authorityType" defaultValue="Carrier">
              <option>Carrier</option>
              <option>Broker</option>
              <option>Property</option>
            </select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="MC number">
            <input name="mcNumber" required placeholder="MC 123456" />
          </Field>
          <Field label="USDOT number">
            <input name="dotNumber" required placeholder="USDOT 1234567" />
          </Field>
        </div>
        <Field label="Description">
          <textarea
            name="description"
            required
            minLength={20}
            maxLength={1500}
            rows={3}
            placeholder="Share the authority type, operating history, and transaction details…"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Asking price (USD)">
            <input name="priceDollars" required type="number" min="1" max="20000000" step="100" placeholder="48500" />
          </Field>
          <Field label="State">
            <input name="state" required minLength={2} maxLength={2} placeholder="AZ" />
          </Field>
          <Field label="City / region">
            <input name="region" required minLength={2} maxLength={80} placeholder="Phoenix, Arizona" />
          </Field>
        </div>
        {canReview && (
          <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-800">
            <input
              type="checkbox"
              className="mt-0.5 accent-[#e9893d]"
              checked={manualReview}
              onChange={(event) => setManualReview(event.target.checked)}
            />
            Allow publication into pending manual review if one or both live FMCSA checks are incomplete. This does not
            mark the listing verified.
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button-primary w-full justify-center" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle size={16} className="animate-spin" /> Checking FMCSA records…
            </>
          ) : (
            <>
              Verify and publish <ArrowRight size={16} />
            </>
          )}
        </button>
        <p className="text-[11px] leading-5 text-slate-400">
          Invalid number formats are blocked. Offline or flagged responses require reviewer/admin manual review; no
          verification badge is fabricated.
        </p>
      </form>
    </Modal>
  );
}

function BoostDialog({
  listing,
  user,
  onClose,
  onNeedAuth,
  notify,
  onBoosted,
}: {
  listing: MarketplaceListing;
  user: SessionUser | null;
  onClose: () => void;
  onNeedAuth: () => void;
  notify: (message: string, tone?: ToastData["tone"]) => void;
  onBoosted: () => void;
}) {
  const [tier, setTier] = useState<BoostTierChoice["key"]>("spotlight");
  const [stage, setStage] = useState<"idle" | "processing" | "verified" | "boosted" | "error">("idle");
  const [clientSecret, setClientSecret] = useState("");
  const [orderId, setOrderId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [error, setError] = useState("");
  const [sandboxMessage, setSandboxMessage] = useState("");
  const selectedTier = boostChoices.find((item) => item.key === tier)!;
  const canPay = user?.role === "broker" || user?.role === "admin";

  async function startCheckout() {
    if (listing.isDemo) {
      setSandboxMessage(
        "Preview records cannot be purchased or promoted. Replace this entry with a live verified listing first."
      );
      return;
    }
    if (!canPay) {
      onNeedAuth();
      return;
    }
    setStage("processing");
    setError("");
    setSandboxMessage("");
    try {
      const idempotencyKey = window.crypto.randomUUID();
      const response = await fetch("/api/payments/create-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ listingId: listing.id, tier, idempotencyKey }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.code === "PAYMENTS_UNCONFIGURED") setSandboxMessage(payload.error);
        else throw new Error(payload.error ?? "Checkout could not be started.");
        setStage("idle");
        return;
      }
      if (!payload.clientSecret || !stripePromise) {
        setSandboxMessage(
          "Stripe test mode is not fully configured. Add a Stripe publishable key, secret key, and webhook signing secret; no order is marked paid."
        );
        setStage("idle");
        return;
      }
      setClientSecret(payload.clientSecret);
      setOrderId(payload.orderId);
      setInvoiceNumber(payload.invoiceNumber ?? "");
      setStage("idle");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Checkout could not be started.");
      setStage("error");
    }
  }

  const checkOrder = useCallback(async () => {
    if (!orderId) return;
    setStage("processing");
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        const response = await fetch(`/api/payments/status?orderId=${encodeURIComponent(orderId)}`, {
          cache: "no-store",
        });
        const payload = await response.json();
        if (response.ok && payload.status === "paid") {
          setStage("verified");
          if (payload.boosted) {
            setStage("boosted");
            onBoosted();
            notify("Payment verified. Your listing promotion is live.", "success");
            return;
          }
        } else if (response.ok && payload.status === "failed") {
          setStage("error");
          setError("Payment failed. No boost was applied.");
          return;
        }
      } catch {
        /* The signed webhook remains authoritative; continue polling. */
      }
      await new Promise((resolve) => setTimeout(resolve, 1250));
    }
    setStage("processing");
    setError(
      "Payment confirmation is still pending. We will not promote the listing until Stripe's signed webhook confirms the order."
    );
  }, [orderId, onBoosted, notify]);

  const printInvoice = () => {
    if (orderId) window.location.href = `/api/export?type=invoice&orderId=${encodeURIComponent(orderId)}`;
  };

  return (
    <Modal title="Promote a listing" onClose={onClose} size="max-w-2xl">
      <div className="modal-header">
        <div>
          <span className="modal-kicker">
            <Sparkles size={14} /> MARKETPLACE PROMOTION
          </span>
          <h2 className="modal-title">Give this listing a lift</h2>
          <p className="modal-subtitle">{listing.companyName} · boost placement expires automatically.</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={19} />
        </button>
      </div>
      <div className="space-y-5 p-6 sm:p-7">
        <LayoutGroup id="boost-tier">
          <div className="grid gap-2 sm:grid-cols-3">
            {boostChoices.map((choice) => (
              <button
                key={choice.key}
                type="button"
                onClick={() => {
                  setTier(choice.key);
                  setClientSecret("");
                  setError("");
                  setStage("idle");
                }}
                className={`tier-card text-left ${tier === choice.key ? "tier-card-active" : ""}`}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold leading-5">{choice.name}</span>
                  {tier === choice.key && <CheckCircle2 size={15} className="shrink-0 text-orange-500" />}
                </span>
                <strong className="mt-3 block text-xl tracking-[-0.04em]">
                  {formatMoney(choice.priceCents)}
                </strong>
                <span className="mt-2 block text-[11px] leading-4 text-slate-500">{choice.description}</span>
                {tier === choice.key && <motion.span layoutId="tier-indicator" className="tier-indicator" />}
              </button>
            ))}
          </div>
        </LayoutGroup>
        {tier === "verifiedHero" && listing.verificationStatus !== "verified" && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-800">
            Verified Hero is available only to live FMCSA-verified listings.
          </p>
        )}
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-[#f8f9f8] px-4 py-3">
          <span className="text-sm text-slate-600">
            Today’s total <span className="ml-1 text-xs text-slate-400">· USD</span>
          </span>
          <strong className="text-xl tracking-[-0.03em] text-slate-950">
            {formatMoney(selectedTier.priceCents)}
          </strong>
        </div>
        {!user && (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs leading-5 text-slate-600">
            A broker or admin session is required. Buyer and seller requests remain separate from payment processing.
          </p>
        )}
        {sandboxMessage && (
          <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-800" role="status">
            {sandboxMessage}
          </p>
        )}
        {clientSecret && stripePromise && (
          <Elements
            stripe={stripePromise}
            options={{
              clientSecret,
              appearance: { theme: "stripe", variables: { colorPrimary: "#e9843a", borderRadius: "12px" } },
            }}
          >
            <PaymentForm onConfirmed={checkOrder} />
          </Elements>
        )}
        {stage !== "idle" && (
          <div className="payment-state-row" aria-live="polite">
            <span className={`payment-state-dot ${stage}`} />
            {stage === "processing"
              ? "Processing securely — waiting for Stripe"
              : stage === "verified"
                ? "Payment verified by server webhook"
                : stage === "boosted"
                  ? "Promotion is live"
                  : "Payment needs attention"}
          </div>
        )}
        {error && (
          <p
            className={
              stage === "processing" && orderId
                ? "rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-800"
                : "form-error"
            }
            role="status"
          >
            {error}
          </p>
        )}
        {stage === "boosted" && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="text-sm font-semibold text-emerald-900">Boost active · {invoiceNumber}</p>
            <p className="mt-1 text-xs leading-5 text-emerald-800">
              Payment and placement were confirmed by the server. Your receipt summary is ready.
            </p>
            <button
              type="button"
              onClick={printInvoice}
              className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-emerald-900 underline"
            >
              <Download size={13} />
              Download invoice workbook
            </button>
          </div>
        )}
        {!clientSecret && (
          <button
            type="button"
            onClick={startCheckout}
            disabled={stage === "processing" || (tier === "verifiedHero" && listing.verificationStatus !== "verified")}
            className="button-primary w-full justify-center disabled:cursor-not-allowed disabled:opacity-50"
          >
            {stage === "processing" ? (
              <>
                <LoaderCircle size={16} className="animate-spin" /> Starting secure checkout…
              </>
            ) : (
              <>
                <WalletCards size={16} /> Continue to secure checkout
              </>
            )}
          </button>
        )}
        <p className="flex items-start gap-2 text-[11px] leading-5 text-slate-400">
          <LockKeyhole size={13} className="mt-0.5 shrink-0" />
          Payments use Stripe Payment Element with server-side intents and signed webhooks. Apple Pay and Google Pay
          availability depends on merchant/domain setup and device support. No client action can mark an order paid.
        </p>
      </div>
    </Modal>
  );
}

export default function Marketplace({ initialListings }: { initialListings: MarketplaceListing[] }) {
  const [inventory, setInventory] = useState(initialListings);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("All inventory");
  const [typeFilter, setTypeFilter] = useState("All authority types");
  const [statusFilter, setStatusFilter] = useState("All availability");
  const [verifyFilter, setVerifyFilter] = useState("All verification");
  const [safetyFilter, setSafetyFilter] = useState("All safety ratings");
  const [insuranceFilter, setInsuranceFilter] = useState("All insurance");
  const [minAge, setMinAge] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [sortBy, setSortBy] = useState("featured");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authOpen, setAuthOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [offerListing, setOfferListing] = useState<MarketplaceListing | null>(null);
  const [activeListing, setActiveListing] = useState<MarketplaceListing | null>(null);
  const [boostListing, setBoostListing] = useState<MarketplaceListing | null>(null);
  const [report, setReport] = useState<ReportData | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkType, setCheckType] = useState<LookupType>("mc");
  const [checkNumber, setCheckNumber] = useState("");
  const [checkError, setCheckError] = useState("");
  const [toast, setToast] = useState<ToastData | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduced = useReducedMotion();

  const notify = useCallback((message: string, tone: ToastData["tone"] = "info") => {
    setToast({ message, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4300);
  }, []);

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload) => {
        if (payload.user) setUser(payload.user as SessionUser);
      })
      .catch(() => undefined);
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setAuthOpen(false);
        setPublishOpen(false);
        setOfferListing(null);
        setActiveListing(null);
        setBoostListing(null);
        setReport(null);
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, []);

  const results = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    let values = inventory.filter((listing) => {
      const matchesQuery =
        !normalizedQuery ||
        [listing.companyName, listing.title, listing.mcNumber, listing.dotNumber, listing.region].some((value) =>
          value.toLowerCase().includes(normalizedQuery)
        );
      const matchesTab =
        tab === "All inventory" ||
        (tab === "FMCSA verified"
          ? listing.verificationStatus === "verified" && !listing.isDemo
          : isBoostActive(listing));
      const matchesType = typeFilter === "All authority types" || listing.authorityType === typeFilter;
      const matchesStatus = statusFilter === "All availability" || listing.status === statusFilter.toLowerCase();
      const matchesVerification =
        verifyFilter === "All verification" || listing.verificationStatus === verifyFilter.toLowerCase();
      const matchesAge = !minAge || listing.authorityAgeMonths >= Number(minAge) * 12;
      const rating = listing.safetyRating.toLowerCase();
      const matchesSafety =
        safetyFilter === "All safety ratings" ||
        (safetyFilter === "Not rated"
          ? rating.includes("not rated") || listing.verificationStatus !== "verified"
          : rating.includes(safetyFilter.toLowerCase()));
      const matchesInsurance =
        insuranceFilter === "All insurance" ||
        (insuranceFilter === "On file"
          ? listing.insuranceActive
          : insuranceFilter === "Not on file"
            ? listing.verificationStatus === "verified" && !listing.insuranceActive
            : listing.verificationStatus !== "verified");
      const price = listing.priceCents / 100;
      const matchesMin = !minPrice || price >= Number(minPrice);
      const matchesMax = !maxPrice || price <= Number(maxPrice);
      return (
        matchesQuery &&
        matchesTab &&
        matchesType &&
        matchesStatus &&
        matchesVerification &&
        matchesAge &&
        matchesSafety &&
        matchesInsurance &&
        matchesMin &&
        matchesMax
      );
    });
    values = [...values].sort((a, b) => {
      if (sortBy === "price-low") return a.priceCents - b.priceCents;
      if (sortBy === "price-high") return b.priceCents - a.priceCents;
      if (sortBy === "age") return b.authorityAgeMonths - a.authorityAgeMonths;
      const boostDiff = Number(isBoostActive(b)) - Number(isBoostActive(a));
      return (
        boostDiff ||
        Number(b.verificationStatus === "verified") - Number(a.verificationStatus === "verified") ||
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    });
    return values;
  }, [
    inventory,
    query,
    tab,
    typeFilter,
    statusFilter,
    verifyFilter,
    safetyFilter,
    insuranceFilter,
    minAge,
    minPrice,
    maxPrice,
    sortBy,
  ]);

  async function refreshInventory() {
    setRefreshing(true);
    try {
      const response = await fetch("/api/listings", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Inventory could not be refreshed.");
      if (payload.listings?.length) setInventory(payload.listings as MarketplaceListing[]);
      notify("Marketplace inventory is up to date.", "success");
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : "Refresh failed.", "error");
    } finally {
      setRefreshing(false);
    }
  }

  async function runLookup(type: LookupType, rawValue: string) {
    const value = rawValue.trim();
    if (!value) {
      setCheckError(`Enter an ${type === "mc" ? "MC" : "USDOT"} number to check.`);
      return;
    }
    setChecking(true);
    setCheckError("");
    try {
      const response = await fetch(`/api/fmcsa?type=${type}&number=${encodeURIComponent(value)}`, {
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok && response.status !== 422) throw new Error(payload.error ?? "FMCSA lookup is unavailable.");
      const snapshot = payload as ReportData;
      setReport(snapshot);
      const knownStatus = ["verified", "pending", "flagged", "offline"].includes(snapshot.verificationStatus ?? "");
      const lookupDigits = snapshot.lookupNumber?.replace(/\D/g, "").replace(/^0+/, "");
      if (knownStatus && lookupDigits) {
        const statusValue = snapshot.verificationStatus as VerificationStatus;
        const matchesLookup = (listing: MarketplaceListing) =>
          listing[snapshot.lookupType === "dot" ? "dotNumber" : "mcNumber"].replace(/\D/g, "").replace(/^0+/, "") ===
          lookupDigits;
        const applySnapshot = (listing: MarketplaceListing): MarketplaceListing => {
          const mcMismatch = Boolean(
            snapshot.mcNumber &&
              snapshot.mcNumber.replace(/\D/g, "").replace(/^0+/, "") !==
                listing.mcNumber.replace(/\D/g, "").replace(/^0+/, "")
          );
          const dotMismatch = Boolean(
            snapshot.dotNumber &&
              snapshot.dotNumber.replace(/\D/g, "").replace(/^0+/, "") !==
                listing.dotNumber.replace(/\D/g, "").replace(/^0+/, "")
          );
          const mismatch = mcMismatch || dotMismatch;
          return {
            ...listing,
            verificationStatus: mismatch ? "flagged" : statusValue,
            verificationNote: mismatch
              ? "FMCSA response did not match both listing identifiers."
              : snapshot.notes?.join(" ") ?? listing.verificationNote,
            authorityAgeMonths: snapshot.authorityAgeMonths ?? listing.authorityAgeMonths,
            safetyRating: snapshot.safetyRating ?? listing.safetyRating,
            powerUnits: snapshot.powerUnits ?? listing.powerUnits,
            drivers: snapshot.drivers ?? listing.drivers,
            insuranceActive: snapshot.bipdInsuranceOnFile ?? listing.insuranceActive,
            outOfService: snapshot.outOfService ?? listing.outOfService,
          };
        };
        setInventory((current) => current.map((listing) => (matchesLookup(listing) ? applySnapshot(listing) : listing)));
        setActiveListing((current) => (current && matchesLookup(current) ? applySnapshot(current) : current));
      }
      if (payload.verificationStatus === "verified") notify("Live FMCSA indicators matched.", "success");
      else if (payload.verificationStatus === "flagged") notify("The live check needs manual review.", "error");
      else notify(payload.error ?? "Check completed with limited data.", "info");
    } catch (caught) {
      setCheckError(caught instanceof Error ? caught.message : "Unable to complete the live lookup.");
    } finally {
      setChecking(false);
    }
  }

  function startOffer(listing: MarketplaceListing) {
    setActiveListing(null);
    if (listing.isDemo) {
      notify("Preview inventory cannot accept offers. Connect verified live inventory first.", "info");
      return;
    }
    setOfferListing(listing);
  }

  function startBoost(listing: MarketplaceListing) {
    setActiveListing(null);
    setBoostListing(listing);
  }

  function handlePublished(listing: MarketplaceListing) {
    setInventory((current) => [listing, ...current.filter((item) => item.id !== listing.id)]);
  }

  function handleOfferSubmitted(listing: MarketplaceListing, reserved: boolean) {
    if (reserved) {
      const expiresIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      setInventory((current) =>
        current.map((item) =>
          item.id === listing.id ? { ...item, status: "reserved", reservationExpiresAt: expiresIso } : item
        )
      );
    }
  }

  function signOut() {
    fetch("/api/auth", { method: "DELETE" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to sign out.");
        setUser(null);
        notify("You have been signed out.", "info");
      })
      .catch((caught) => notify(caught instanceof Error ? caught.message : "Sign out failed.", "error"));
  }

  const clearFilters = () => {
    setQuery("");
    setTypeFilter("All authority types");
    setStatusFilter("All availability");
    setVerifyFilter("All verification");
    setSafetyFilter("All safety ratings");
    setInsuranceFilter("All insurance");
    setMinAge("");
    setMinPrice("");
    setMaxPrice("");
    setTab("All inventory");
  };

  return (
    <main className="min-h-screen bg-[#f4f5f2] text-slate-900">
      <header className="site-header no-print">
        <div className="site-header-inner">
          <a href="#top" className="brand-lockup" aria-label="Weundy home">
            <span className="brand-icon">
              <Truck size={19} strokeWidth={2.2} />
            </span>
            <span className="brand-word">
              WEUNDY<span className="brand-sub">AUTHORITY MARKETPLACE</span>
            </span>
          </a>
          <nav className={`site-nav ${mobileNavOpen ? "site-nav-open" : ""}`} aria-label="Main navigation">
            <a href="#marketplace" onClick={() => setMobileNavOpen(false)}>
              Marketplace
            </a>
            <a href="#verification" onClick={() => setMobileNavOpen(false)}>
              Verification
            </a>
            <a href="#how-it-works" onClick={() => setMobileNavOpen(false)}>
              How it works
            </a>
          </nav>
          <div className="header-actions">
            <button
              type="button"
              onClick={() => {
                if (user) signOut();
                else {
                  setAuthMode("login");
                  setAuthOpen(true);
                }
              }}
              className="account-button"
            >
              <span className="account-avatar">{user ? user.name.slice(0, 1).toUpperCase() : "↗"}</span>
              <span className="hidden sm:inline">{user ? "Sign out" : "Sign in"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!user || !["broker", "reviewer", "admin"].includes(user.role)) {
                  setAuthMode(user ? "register" : "login");
                  setAuthOpen(true);
                  if (user) notify("Broker access is required. Sign up with your admin invitation code.", "info");
                } else setPublishOpen(true);
              }}
              className="button-primary header-cta"
            >
              List authority <ArrowUpRight size={15} />
            </button>
            <button
              type="button"
              className="icon-button mobile-menu-button"
              aria-label="Toggle navigation"
              onClick={() => setMobileNavOpen((value) => !value)}
            >
              {mobileNavOpen ? <X size={19} /> : <Menu size={19} />}
            </button>
          </div>
        </div>
      </header>

      <div id="top" className="page-wrap">
        <section className="hero-panel" aria-labelledby="hero-heading">
          <Image
            src="/authoritylot/hero-trucks-banner.jpeg"
            alt="Long-haul truck crossing an American highway at dusk"
            fill
            priority
            sizes="(max-width: 768px) 100vw, 1400px"
            className="hero-image"
          />
          <div className="hero-shade" />
          <div className="hero-contour" aria-hidden="true" />
          <div className="hero-copy">
            <div className="hero-live-label">
              <span className="live-dot" /> INDEPENDENT AUTHORITY MARKETPLACE <span className="hero-label-divider" />{" "}
              MC / USDOT
            </div>
            <h1 id="hero-heading">
              Own the authority.
              <br />
              <span>Open what’s next.</span>
            </h1>
            <p className="hero-description">
              Find an operating foundation for your next move.
              <br className="hidden sm:block" /> Real carrier records. Direct FMCSA checks. Clear next steps.
            </p>
            <div className="hero-buttons">
              <a href="#marketplace" className="button-primary hero-primary">
                Explore inventory <ArrowRight size={16} />
              </a>
              <a href="#how-it-works" className="hero-secondary">
                How it works <ArrowUpRight size={15} />
              </a>
            </div>
            <div className="hero-signals">
              <span>
                <ShieldCheck size={14} /> Live verification
              </span>
              <i />
              <span>
                <LockKeyhole size={13} /> Secure offers
              </span>
              <i />
              <span>
                <FileCheck2 size={14} /> Export-ready records
              </span>
            </div>
          </div>
          <div className="hero-checker" id="verification">
            <div className="checker-heading">
              <div>
                <span className="checker-kicker">THE FAST CHECK</span>
                <h2>Know before you move.</h2>
              </div>
              <div className="checker-seal">
                <ShieldCheck size={17} />
              </div>
            </div>
            <p className="checker-copy">Pull an FMCSA snapshot by MC or USDOT number.</p>
            <LayoutGroup id="lookup-type">
              <div className="lookup-toggle">
                {(["mc", "dot"] as const).map((type) => (
                  <button
                    type="button"
                    key={type}
                    onClick={() => {
                      setCheckType(type);
                      setCheckError("");
                    }}
                    className={`lookup-toggle-item ${checkType === type ? "lookup-toggle-active" : ""}`}
                  >
                    {checkType === type && (
                      <motion.span
                        layoutId="lookup-active"
                        className="lookup-active-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      />
                    )}
                    <span>{type === "mc" ? "MC number" : "USDOT number"}</span>
                  </button>
                ))}
              </div>
            </LayoutGroup>
            <form
              className="lookup-form"
              onSubmit={(event) => {
                event.preventDefault();
                void runLookup(checkType, checkNumber);
              }}
            >
              <div className="lookup-input-wrap">
                <span>{checkType === "mc" ? "MC" : "DOT"}</span>
                <input
                  value={checkNumber}
                  onChange={(event) => {
                    setCheckNumber(event.target.value);
                    setCheckError("");
                  }}
                  placeholder={checkType === "mc" ? "e.g. 1482716" : "e.g. 4398216"}
                  inputMode="numeric"
                  aria-label={`${checkType === "mc" ? "MC" : "USDOT"} number`}
                />
              </div>
              <button className="lookup-submit" type="submit" disabled={checking} aria-label="Check authority">
                {checking ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowRight size={18} />}
              </button>
            </form>
            {checkError ? (
              <p className="checker-error" role="alert">
                {checkError}
              </p>
            ) : (
              <p className="checker-footnote">
                <LockKeyhole size={11} /> Your query stays on the server. No WebKey reaches the browser.
              </p>
            )}
            <button
              type="button"
              className="checker-report-link"
              onClick={() => {
                if (checkNumber) void runLookup(checkType, checkNumber);
                else document.querySelector<HTMLInputElement>(".lookup-input-wrap input")?.focus();
              }}
            >
              Open a carrier report <ArrowUpRight size={12} />
            </button>
          </div>
          <div className="hero-index" aria-hidden="true">
            <span>01</span>
            <i />
            <span>06</span>
          </div>
        </section>

        <section className="proof-row" aria-label="Marketplace capabilities">
          <div className="proof-item">
            <span className="proof-icon">
              <ShieldCheck size={18} />
            </span>
            <div>
              <strong>Checked at source</strong>
              <span>FMCSA QCMobile, when connected</span>
            </div>
          </div>
          <div className="proof-item">
            <span className="proof-icon">
              <Handshake size={18} />
            </span>
            <div>
              <strong>Built for real deals</strong>
              <span>Offers, reservation locks, audit trail</span>
            </div>
          </div>
          <div className="proof-item">
            <span className="proof-icon">
              <WalletCards size={18} />
            </span>
            <div>
              <strong>Seller-led promotion</strong>
              <span>Boosts activate only after Stripe</span>
            </div>
          </div>
          <div className="proof-mark">
            <span className="proof-mark-line" />
            <span>
              MOVE WITH
              <br />
              <b>CLARITY.</b>
            </span>
          </div>
        </section>

        <section id="marketplace" className="market-section">
          <div className="market-heading-row">
            <div>
              <div className="section-overline">
                <span /> CURRENT MARKETPLACE
              </div>
              <h2 className="section-title">Find your next authority.</h2>
              <p className="section-subtitle">Browse the opportunity. Verify the record. Make your move.</p>
            </div>
            <div className="market-heading-actions">
              <span className="market-updated">
                <span className="live-dot" /> {inventory.length} {inventory.length === 1 ? "listing" : "listings"}
              </span>
              <button
                type="button"
                className="button-secondary export-button"
                onClick={() => {
                  window.location.href = "/api/export";
                }}
              >
                <Download size={14} /> Export Excel
              </button>
            </div>
          </div>

          <div className="market-toolbar">
            <div className="market-tab-list" role="tablist" aria-label="Marketplace views">
              <LayoutGroup id="market-tabs">
                {["All inventory", "FMCSA verified", "Top placements"].map((item) => (
                  <button
                    role="tab"
                    aria-selected={tab === item}
                    key={item}
                    onClick={() => setTab(item)}
                    className={`market-tab ${tab === item ? "market-tab-active" : ""}`}
                  >
                    {tab === item && (
                      <motion.span
                        layoutId="market-tab-highlight"
                        className="market-tab-highlight"
                        transition={{ type: "spring", stiffness: 450, damping: 36 }}
                      />
                    )}
                    <span>
                      {item === "Top placements" ? (
                        <>
                          <Sparkles size={13} /> Top placements
                        </>
                      ) : item === "FMCSA verified" ? (
                        <>
                          <BadgeCheck size={14} /> FMCSA verified
                        </>
                      ) : (
                        item
                      )}
                    </span>
                  </button>
                ))}
              </LayoutGroup>
            </div>
            <button type="button" className="refresh-button" onClick={refreshInventory} disabled={refreshing}>
              <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />{" "}
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>

          <div className="filter-panel">
            <label className="market-search">
              <Search size={17} />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by company, MC or USDOT…"
                aria-label="Search marketplace listings"
              />
              <kbd>/</kbd>
            </label>
            <div className="filter-controls">
              <span className="filter-label">
                <Filter size={13} /> Filter
              </span>
              <select
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
                aria-label="Filter by authority type"
              >
                <option>All authority types</option>
                <option>Carrier</option>
                <option>Broker</option>
                <option>Property</option>
              </select>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                aria-label="Filter by availability"
              >
                <option>All availability</option>
                <option>Available</option>
                <option>Reserved</option>
                <option>Sold</option>
              </select>
              <select
                value={verifyFilter}
                onChange={(event) => setVerifyFilter(event.target.value)}
                aria-label="Filter by verification"
              >
                <option>All verification</option>
                <option>Verified</option>
                <option>Pending</option>
                <option>Flagged</option>
                <option>Offline</option>
              </select>
              <select
                value={minAge}
                onChange={(event) => setMinAge(event.target.value)}
                aria-label="Minimum authority age"
              >
                <option value="">All ages</option>
                <option value="1">1+ year</option>
                <option value="2">2+ years</option>
                <option value="5">5+ years</option>
                <option value="10">10+ years</option>
              </select>
              <select
                value={safetyFilter}
                onChange={(event) => setSafetyFilter(event.target.value)}
                aria-label="Filter by safety rating"
              >
                <option>All safety ratings</option>
                <option>Satisfactory</option>
                <option>Conditional</option>
                <option>Unsatisfactory</option>
                <option>Not rated</option>
              </select>
              <select
                value={insuranceFilter}
                onChange={(event) => setInsuranceFilter(event.target.value)}
                aria-label="Filter by insurance"
              >
                <option>All insurance</option>
                <option>On file</option>
                <option>Not on file</option>
                <option>Not verified</option>
              </select>
              <div className="price-inputs">
                <span>$</span>
                <input
                  aria-label="Minimum price"
                  type="number"
                  min="0"
                  value={minPrice}
                  onChange={(event) => setMinPrice(event.target.value)}
                  placeholder="Min"
                />
                <i>–</i>
                <input
                  aria-label="Maximum price"
                  type="number"
                  min="0"
                  value={maxPrice}
                  onChange={(event) => setMaxPrice(event.target.value)}
                  placeholder="Max"
                />
              </div>
            </div>
            <label className="sort-control">
              <ArrowDownWideNarrow size={14} />
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} aria-label="Sort listings">
                <option value="featured">Recommended</option>
                <option value="price-low">Price: low to high</option>
                <option value="price-high">Price: high to low</option>
                <option value="age">Authority age</option>
              </select>
              <ChevronDown size={13} />
            </label>
          </div>

          {inventory.some((item) => item.isDemo) && (
            <div className="preview-disclosure">
              <ShieldQuestion size={15} />
              <span>
                <strong>Preview inventory.</strong> These illustrative records are not real carrier offers; buyer requests
                and paid promotion are disabled until replaced by live, reviewed data.
              </span>
              <a href="#verification">
                Run a live check <ArrowUpRight size={12} />
              </a>
            </div>
          )}

          <div className="results-summary">
            <p>
              Showing <strong>{results.length}</strong> of <strong>{inventory.length}</strong> authorities
            </p>
            <button type="button" onClick={clearFilters} className="clear-filters">
              Clear filters <X size={12} />
            </button>
          </div>
          <AnimatePresence mode="wait">
            {results.length ? (
              <motion.div
                key="results"
                className="listing-grid"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: reduced ? 0 : 0.2 }}
              >
                {results.map((listing, index) => (
                  <MarketplaceCard
                    key={listing.id}
                    listing={listing}
                    index={index}
                    onOpen={setActiveListing}
                    onOffer={startOffer}
                    onBoost={startBoost}
                  />
                ))}
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                className="empty-state"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
              >
                <div className="empty-state-icon">
                  <Search size={22} />
                </div>
                <h3>No matching authorities</h3>
                <p>Adjust your search or clear some filters to see more inventory.</p>
                <button type="button" className="button-secondary" onClick={clearFilters}>
                  Clear all filters
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="inventory-footer">
            <span>
              <LockKeyhole size={13} /> Every transaction requires independent diligence.
            </span>
            <button
              type="button"
              onClick={() =>
                notify("Seller support: use the workspace sign-in to connect with your marketplace team.", "info")
              }
            >
              Need help? <ArrowUpRight size={12} />
            </button>
          </div>
        </section>

        <section id="how-it-works" className="how-section">
          <div className="how-intro">
            <span className="section-overline">
              <span /> A CLEARER ROUTE
            </span>
            <h2 className="section-title">
              From first check
              <br />
              to confident close.
            </h2>
            <p className="section-subtitle">
              The authority is only the beginning. Weundy gives both sides a more considered way to do the work.
            </p>
            <a href="#verification" className="text-link mt-5 inline-flex items-center gap-2">
              Start with a live check <ArrowRight size={14} />
            </a>
          </div>
          <div className="how-steps">
            {[
              {
                n: "01",
                title: "Find the fit",
                description: "Search by MC, USDOT, authority type, age, price, and current availability.",
                icon: Search,
              },
              {
                n: "02",
                title: "Verify the record",
                description: "Pull a server-side FMCSA snapshot and read the indicators before you proceed.",
                icon: ShieldCheck,
              },
              {
                n: "03",
                title: "Make a private offer",
                description: "Send a proposal and optionally request a 15-minute reservation hold.",
                icon: Handshake,
              },
              {
                n: "04",
                title: "Close with clarity",
                description: "Keep a dated audit trail and export a deal summary for your records.",
                icon: FileCheck2,
              },
            ].map((step) => {
              const Icon = step.icon;
              return (
                <div className="how-step" key={step.n}>
                  <span className="how-step-number">{step.n}</span>
                  <span className="how-step-icon">
                    <Icon size={17} />
                  </span>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                  <ArrowUpRight size={16} className="how-step-arrow" />
                </div>
              );
            })}
          </div>
        </section>

        <section className="closing-strip">
          <div className="closing-mark">
            <Truck size={21} />
          </div>
          <div>
            <span className="section-overline">YOUR NEXT MILE STARTS HERE</span>
            <h2>Make the next move a good one.</h2>
          </div>
          <a href="#marketplace" className="button-primary">
            Explore authorities <ArrowRight size={15} />
          </a>
        </section>
      </div>

      <footer className="site-footer no-print">
        <div className="footer-inner">
          <a href="#top" className="brand-lockup footer-brand">
            <span className="brand-icon">
              <Truck size={17} />
            </span>
            <span className="brand-word">
              WEUNDY<span className="brand-sub">AUTHORITY MARKETPLACE</span>
            </span>
          </a>
          <p>Authority trading, with the details in the open.</p>
          <div>
            <a href="#verification">Verification</a>
            <a href="#how-it-works">Process</a>
            <span>© {new Date().getFullYear()} Weundy</span>
          </div>
        </div>
        <p className="footer-disclaimer">
          WEUNDY is a marketplace and screening tool, not an FMCSA transfer service, law firm, escrow agent, or insurer.
          Authority transferability and carrier compliance are subject to current federal requirements and independent
          review.
        </p>
      </footer>

      <AnimatePresence>
        {toast && (
          <motion.div
            className={`toast toast-${toast.tone}`}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: reduced ? 0 : 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
          >
            <span className="toast-icon">
              {toast.tone === "success" ? <Check size={15} /> : toast.tone === "error" ? <ShieldAlert size={15} /> : <Zap size={15} />}
            </span>
            <span>{toast.message}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {authOpen && (
          <AuthDialog
            key="auth"
            mode={authMode}
            onClose={() => setAuthOpen(false)}
            onSuccess={(nextUser) => setUser(nextUser)}
            notify={notify}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {publishOpen && user && (
          <PublishDialog
            key="publish"
            user={user}
            onClose={() => setPublishOpen(false)}
            onPublished={handlePublished}
            notify={notify}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {offerListing && (
          <OfferDialog
            key="offer"
            listing={offerListing}
            onClose={() => setOfferListing(null)}
            onSuccess={handleOfferSubmitted}
            notify={notify}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {activeListing && (
          <ListingDialog
            key={activeListing.id}
            listing={activeListing}
            user={user}
            onClose={() => setActiveListing(null)}
            onOffer={startOffer}
            onBoost={startBoost}
            onVerify={(listing, type) => void runLookup(type, type === "mc" ? listing.mcNumber : listing.dotNumber)}
            onPrint={() => window.print()}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>{report && <ReportDialog key="report" report={report} onClose={() => setReport(null)} />}</AnimatePresence>
      <AnimatePresence>
        {boostListing && (
          <BoostDialog
            key={boostListing.id}
            listing={boostListing}
            user={user}
            onClose={() => setBoostListing(null)}
            onNeedAuth={() => {
              setBoostListing(null);
              setAuthMode("login");
              setAuthOpen(true);
            }}
            notify={notify}
            onBoosted={() => {
              void refreshInventory();
            }}
          />
        )}
      </AnimatePresence>
    </main>
  );
}
