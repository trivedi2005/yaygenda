import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown, ArrowRight, ArrowUpRight, BadgeCheck, Bell, CalendarDays, Camera, Phone,
  Check, CheckCheck, ChevronDown, CircleDollarSign, ClipboardList, Clock3,
  Heart, ImagePlus, LayoutDashboard, LocateFixed, LogOut, MapPin, MessageCircle, Quote,
  Plus, Search, Send, ShieldCheck, SlidersHorizontal, Sparkles, Users, X,
} from "lucide-react";

const API = import.meta.env.VITE_API_URL || `${window.location.protocol}//${window.location.hostname}:8000`;
const CATEGORIES = ["Venues", "Catering", "Decor & Florals", "Photography & Video", "Entertainment & Music", "Event Planning", "Cakes & Desserts", "Beauty & Styling", "Rentals & AV", "Other", "Banquet Halls", "Flowers & Decor", "Bridal/Groom Clothes", "Photography", "Makeup", "Pandits", "DJ/Music"];
const EVENT_PRESETS = ["Birthday party", "Wedding", "Engagement", "Anniversary", "Baby shower", "Graduation", "Housewarming", "Corporate event", "Conference", "Sports event", "Fundraiser", "Retirement party", "Religious celebration", "Holiday party", "Family reunion"];
const SPLITS = { Venues: 25, Catering: 20, "Decor & Florals": 15, "Photography & Video": 12, "Entertainment & Music": 10, "Cakes & Desserts": 8, "Rentals & AV": 5, Other: 5 };
const TIERS = { Budget: 1800, Standard: 4200, Luxury: 9500 };
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const imageUrl = (value) => value?.startsWith("http") ? value : `${API}${value || ""}`;
const vendorMapUrl = (vendor) => {
  const place = vendor.latitude != null && vendor.longitude != null
    ? `${vendor.latitude},${vendor.longitude}`
    : vendor.location_address;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
};

function normalizeSplits(values) {
  const entries = Object.entries(values);
  const total = entries.reduce((sum, [, value]) => sum + Math.max(0, Number(value) || 0), 0);
  if (!total) return { ...SPLITS };
  const shares = entries.map(([key, value]) => {
    const raw = Math.max(0, Number(value) || 0) * 100 / total;
    return { key, amount: Math.floor(raw), remainder: raw - Math.floor(raw) };
  });
  const remaining = 100 - shares.reduce((sum, item) => sum + item.amount, 0);
  const ranked = [...shares].sort((a, b) => b.remainder - a.remainder);
  for (let index = 0; index < remaining; index += 1) ranked[index].amount += 1;
  const amounts = new Map(ranked.map(({ key, amount }) => [key, amount]));
  return Object.fromEntries(entries.map(([key]) => [key, amounts.get(key)]));
}

async function request(path, { token, ...options } = {}) {
  const headers = { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers };
  const response = await fetch(`${API}${path}`, { ...options, headers, credentials: "include" });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.detail || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

function Field({ label, ...props }) {
  return <label className="field"><span>{label}</span><input {...props} /></label>;
}

function Brand({ compact = false }) {
  return <div className={`brand ${compact ? "brand-small" : ""}`}><span className="brand-mark"><Sparkles size={18} /></span><span>Yay<span className="brand-accent">genda</span></span></div>;
}

function Login({ onLogin, initialMode, onNavigate, initialError = "" }) {
  const [signup, setSignup] = useState(initialMode === "register");
  const [role, setRole] = useState("customer");
  const [forgot, setForgot] = useState(false);
  const [registrationCodeSent, setRegistrationCodeSent] = useState(false);
  const [resetCodeSent, setResetCodeSent] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", phone: "" });
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSignup(initialMode === "register"); }, [initialMode]);
  useEffect(() => { if (initialError) setError(initialError); }, [initialError]);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      if (signup) {
        const result = await request(
          registrationCodeSent ? "/api/auth/register/verify" : "/api/auth/register",
          {
            method: "POST",
            body: JSON.stringify(registrationCodeSent ? { email: form.email, code } : { ...form, role }),
          },
        );
        if (registrationCodeSent) onLogin(result);
        else {
          setRegistrationCodeSent(true);
          setInfo(result.message);
        }
      } else if (forgot) {
        if (!resetCodeSent) {
          const result = await request("/api/auth/password-reset/start", {
            method: "POST",
            body: JSON.stringify({ email: form.email }),
          });
          setResetCodeSent(true);
          setInfo(result.message);
        } else {
          const result = await request("/api/auth/password-reset/complete", {
            method: "POST",
            body: JSON.stringify({ email: form.email, code, new_password: newPassword }),
          });
          setForgot(false);
          setResetCodeSent(false);
          setCode("");
          setNewPassword("");
          setInfo(result.message);
        }
      } else {
        const result = await request("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ email: form.email, password: form.password }),
        });
        onLogin(result);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const result = signup
        ? await request("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({ ...form, role }),
        })
        : await request("/api/auth/password-reset/start", {
          method: "POST",
          body: JSON.stringify({ email: form.email }),
        });
      setInfo(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function changeMode(registering) {
    setSignup(registering);
    setForgot(false);
    setRegistrationCodeSent(false);
    setResetCodeSent(false);
    setCode("");
    setNewPassword("");
    setError("");
    setInfo("");
    onNavigate(registering ? "register" : "login");
  }
  function startRecovery() {
    setForgot(true);
    setResetCodeSent(false);
    setCode("");
    setNewPassword("");
    setError("");
    setInfo("");
  }
  const codeSent = signup ? registrationCodeSent : resetCodeSent;
  return (
    <main className="login-layout">
      <section className="login-story">
        <div className="login-story-inner">
          <Brand />
          <div className="story-copy">
            <span className="eyebrow light-eyebrow"><Sparkles size={14} /> EVERY EVENT, IN SYNC</span>
            <h1>All the little<br />things. <em>One lovely</em><br />big day.</h1>
            <p>Find your people, make a plan, and enjoy the moments that matter. Every celebration starts right here.</p>
          </div>
          <div className="story-foot"><span>Thoughtful planning, made simple.</span></div>
        </div>
      </section>
      <section className="login-panel">
        <div className="login-form-wrap">
          {!forgot && <div className="auth-page-tabs"><button className={!signup ? "selected" : ""} onClick={() => changeMode(false)}>Log in</button><button className={signup ? "selected" : ""} onClick={() => changeMode(true)}>Register</button></div>}
          <span className="eyebrow">{forgot ? "ACCOUNT RECOVERY" : signup ? "JOIN YOUR EVENT COMMUNITY" : "WELCOME TO EVENTSYNC"}</span>
          <h2>{forgot ? "Reset your password" : signup ? registrationCodeSent ? "Verify your mobile" : "Start your story" : "Let’s get planning"}</h2>
          <p className="muted">{forgot
            ? resetCodeSent ? "Enter the code sent to your verified mobile and choose a new password." : "We’ll send a one-time code to the verified mobile linked to your account."
            : signup
              ? registrationCodeSent ? "Enter the code we sent to finish creating your account." : "Choose your account type and we’ll set up the right workspace for you."
              : "Sign in and pick up right where you left off."}</p>
          {signup && !registrationCodeSent && <><div className="role-picker"><button type="button" className={role === "customer" ? "selected" : ""} onClick={() => setRole("customer")}><Heart size={14} /> Event planner</button><button type="button" className={role === "vendor" ? "selected" : ""} onClick={() => setRole("vendor")}><Sparkles size={14} /> Event vendor</button></div><div className="role-benefit"><span>{role === "customer" ? <Heart size={16} /> : <Sparkles size={16} />}</span><div><strong>{role === "customer" ? "Your planning workspace" : "Your vendor business portal"}</strong><small>{role === "customer" ? "Plan celebrations, compare event vendors, track your budget, and keep every conversation together." : "Create your business profile, upload a gallery, manage dates, and respond to client enquiries."}</small></div></div></>}
          <form onSubmit={submit} className="login-form">
            {signup && !registrationCodeSent && <Field label="Your name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Your name" />}
            <Field label="Email address" type="email" required value={form.email} disabled={signup && registrationCodeSent} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@example.com" />
            {signup && !registrationCodeSent && <Field label="Mobile number" type="tel" required pattern="^\+[1-9]\d{7,14}$" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+919876543210" />}
            {!forgot && (!signup || !registrationCodeSent) && <Field label="Password" type="password" required minLength={signup ? 12 : 8} value={form.password} disabled={signup && registrationCodeSent} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={signup ? "At least 12 characters" : "Your password"} />}
            {codeSent && <Field label="Verification code" type="text" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter the code" />}
            {forgot && resetCodeSent && <Field label="New password" type="password" required minLength={12} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 12 characters" />}
            {error && <div className="form-error" role="alert">{error}</div>}
            {info && <div className="form-success" role="status">{info}</div>}
            {!signup && !forgot && <button className="auth-inline-action" type="button" onClick={startRecovery}>Forgot password?</button>}
            <button className="btn btn-primary btn-wide" disabled={busy}>{busy ? "One moment..." : forgot ? resetCodeSent ? "Reset password" : "Send reset code" : signup ? registrationCodeSent ? "Verify and create account" : "Send verification code" : "Sign in"} <ArrowRight size={17} /></button>
          </form>
          {codeSent && <button className="auth-inline-action auth-resend" type="button" disabled={busy} onClick={resendCode}>Resend code</button>}
          <div className="switch-auth">{forgot
            ? <button type="button" onClick={() => { setForgot(false); setResetCodeSent(false); setCode(""); setNewPassword(""); setError(""); setInfo(""); }}>Back to login</button>
            : <>{signup ? "Already have an account?" : "New to Yaygenda?"}<button type="button" onClick={() => changeMode(!signup)}> {signup ? "Log in" : "Register"}</button></>}</div>
          {!forgot && <div className="login-privacy"><ShieldCheck size={15} /> Your details stay private until you choose to connect.</div>}
        </div>
      </section>
    </main>
  );
}

function Sidebar({ user, page, setPage, onLogout }) {
  const links = user.role === "customer"
    ? [["overview", "Overview", "Home", LayoutDashboard], ["marketplace", "Find vendors", "Vendors", Search], ["shortlist", "My shortlist", "Saved", Heart], ["budget", "Budget planner", "Budget", CircleDollarSign], ["inbox", "Messages", "Inbox", MessageCircle], ["account", "Account security", "Account", ShieldCheck]]
    : user.role === "vendor"
      ? [["portal", "Business profile", "Profile", LayoutDashboard], ["leads", "Lead inbox", "Leads", MessageCircle], ["availability", "Availability", "Dates", CalendarDays], ["account", "Account security", "Account", ShieldCheck]]
      : [["admin", "Overview", "Overview", LayoutDashboard], ["approvals", "Vendor approvals", "Review", ShieldCheck], ["account", "Account security", "Account", ShieldCheck]];
  return <aside className="sidebar">
    <div className="sidebar-brand"><Brand /></div>
    <div className="workspace-label">WORKSPACE</div>
    <nav>{links.map(([id, label, mobileLabel, Icon]) => <button key={id} aria-label={label} title={label} onClick={() => setPage(id)} className={`side-link ${page === id ? "active" : ""}`}><Icon size={18} /><span className="desktop-nav-label">{label}</span><span className="mobile-nav-label">{mobileLabel}</span>{id === "inbox" && <span className="nav-dot" />}</button>)}</nav>
    <div className="sidebar-bottom">
      <div className="help-card"><span className="help-icon"><Sparkles size={17} /></span><strong>Need a hand?</strong><small>We’re here to make planning feel easy.</small><button onClick={() => setPage(user.role === "customer" ? "inbox" : user.role === "vendor" ? "leads" : "approvals")}>Chat with us <ArrowUpRight size={14} /></button></div>
      <div className="profile-row"><span className="profile-avatar">{user.name?.slice(0, 1).toUpperCase()}</span><div className="profile-copy"><strong>{user.name}</strong><small>{user.role === "customer" ? "Event planner" : user.role === "vendor" ? "Event vendor" : "Administrator"}</small></div><button className="icon-button logout-button" title="Sign out" onClick={onLogout}><LogOut size={17} /></button></div>
    </div>
  </aside>;
}

function Topbar({ title, user, onAccount }) {
  return <header className="topbar"><div><div className="breadcrumb">MY WORKSPACE <span>/</span> {title.toUpperCase()}</div><h1>{title}</h1></div><div className="topbar-actions"><div className="today-chip"><CalendarDays size={15} /> Let’s plan something lovely</div><button className="icon-button notification-button" aria-label="Notifications"><Bell size={18} /><i /></button><button className="profile-avatar top-avatar top-avatar-button" aria-label={`Account security for ${user.name}`} title="Account security" onClick={onAccount}>{user.name?.slice(0, 1).toUpperCase()}</button></div></header>;
}

function StatCard({ label, value, note, icon: Icon, tone = "rose" }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={19} /></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-note">{note}</div></div>;
}

function VendorDetails({ vendor, saved, onSave, onChat, onContact, onClose }) {
  const closeButton = useRef(null);
  const photos = (vendor.photos || []).filter((item) => !/\.(mp4|webm)$/i.test(item));
  const videos = (vendor.photos || []).filter((item) => /\.(mp4|webm)$/i.test(item));
  const hasPrice = Number(vendor.min_price) > 0 || Number(vendor.max_price) > 0;

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    closeButton.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
      previousFocus?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div className="vendor-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="vendor-detail-modal" role="dialog" aria-modal="true" aria-labelledby={`vendor-detail-title-${vendor.id}`}>
        <header className="vendor-detail-header">
          <div><span className="eyebrow">VENDOR DETAILS</span><h2 id={`vendor-detail-title-${vendor.id}`}>{vendor.business_name}</h2></div>
          <button ref={closeButton} type="button" className="icon-button" onClick={onClose} aria-label="Close vendor details"><X size={19} /></button>
        </header>
        <div className="vendor-detail-content">
          <div className="vendor-detail-gallery">
            {photos.length || videos.length ? <>
              {photos.map((photo, index) => <img src={imageUrl(photo)} key={photo} alt={`${vendor.business_name} gallery photo ${index + 1}`} />)}
              {videos.map((video) => <video src={imageUrl(video)} key={video} controls preload="metadata" aria-label={`${vendor.business_name} gallery video`} />)}
            </> : <div className="vendor-detail-no-photo"><Camera size={24} /><span>No photos added yet</span></div>}
          </div>
          <div className="vendor-detail-location"><MapPin size={15} /> {[vendor.area, vendor.city].filter(Boolean).join(", ")}</div>
          {vendor.location_visible && vendor.location_address && <p className="vendor-detail-address">{vendor.location_address}</p>}
          {vendor.location_visible && (vendor.location_address || vendor.latitude != null) && <a className="vendor-map-link" href={vendorMapUrl(vendor)} target="_blank" rel="noopener noreferrer"><MapPin size={14} /> Open map <ArrowUpRight size={13} /></a>}
          <div className="vendor-detail-price"><span>PACKAGE PRICE RANGE · INR</span><strong>{hasPrice ? `${money(vendor.min_price)} – ${money(vendor.max_price)}` : "Price on request"}</strong>{vendor.per_plate > 0 && <small>{money(vendor.per_plate)} per plate</small>}</div>
          {vendor.event_types?.length > 0 && <div className="vendor-detail-section"><h3>Events served</h3><div className="vendor-event-tags">{vendor.event_types.map((event) => <span key={event}>{event}</span>)}</div></div>}
          {vendor.description && <div className="vendor-detail-section"><h3>About</h3><p>{vendor.description}</p></div>}
          {vendor.inclusions?.length > 0 && <div className="vendor-detail-section"><h3>Included</h3><ul>{vendor.inclusions.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          {vendor.exclusions?.length > 0 && <div className="vendor-detail-section vendor-detail-extras"><h3>Extra costs to plan for</h3><ul>{vendor.exclusions.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          {vendor.capacity > 0 && <div className="vendor-detail-capacity"><Users size={15} /> Guest capacity up to {vendor.capacity.toLocaleString("en-IN")}</div>}
          <div className="vendor-detail-actions">
            {saved ? <>
              <button type="button" className="btn btn-outline" onClick={() => onContact(vendor, "call")} disabled={!vendor.phone}><Phone size={15} /> Call</button>
              <button type="button" className="btn btn-outline" onClick={() => onContact(vendor, "whatsapp")} disabled={!vendor.whatsapp}><MessageCircle size={15} /> WhatsApp</button>
            </> : <button type="button" className="btn btn-outline" onClick={() => onSave(vendor)}><Heart size={15} /> Save to unlock direct contact</button>}
            <button type="button" className="btn btn-primary" onClick={() => { onClose(); onChat(vendor); }}><MessageCircle size={15} /> Message vendor</button>
          </div>
          {!saved && <p className="vendor-contact-note">Direct phone and WhatsApp details are shared after you shortlist this vendor. You can message them here anytime.</p>}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function VendorCard({ vendor, saved, onSave, onChat, onContact, compact = false }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const closeDetails = useCallback(() => setDetailsOpen(false), []);
  const photo = vendor.photos?.find((item) => !/\.(mp4|webm)$/i.test(item));
  const hasPrice = Number(vendor.min_price) > 0 || Number(vendor.max_price) > 0;
  return <article className={`vendor-card ${compact ? "vendor-card-compact" : ""}`}>
    <div className="vendor-photo" style={{ backgroundImage: photo ? `url("${imageUrl(photo)}")` : "linear-gradient(135deg,#f6a4ad,#ffd08a)" }}>
      <span className="photo-tag">{vendor.category}</span>
      <button className={`save-button ${saved ? "saved" : ""}`} onClick={() => onSave(vendor)} title={saved ? "Remove from shortlist" : "Add to shortlist"}><Heart size={17} fill={saved ? "currentColor" : "none"} /></button>
      {vendor.is_verified && <span className="verified-tag"><BadgeCheck size={13} /> VERIFIED</span>}
    </div>
    <div className="vendor-details">
      <div className="vendor-place">{vendor.area ? `${vendor.area}, ` : ""}{vendor.city}</div>
      <h3>{vendor.business_name}</h3>
      {!compact && <p className="vendor-description">{vendor.description}</p>}
      {vendor.location_visible && vendor.location_address && <div className="vendor-location-address">{vendor.location_address}</div>}
      {vendor.location_visible && (vendor.location_address || vendor.latitude != null) && <a className="vendor-map-link" href={vendorMapUrl(vendor)} target="_blank" rel="noopener noreferrer"><MapPin size={14} /> Open map <ArrowUpRight size={13} /></a>}
      <div className="vendor-price"><strong>{hasPrice ? `${money(vendor.min_price)} – ${money(vendor.max_price)}` : "Price on request"}</strong><span>package range</span>{vendor.per_plate > 0 && <span className="plate-price">· {money(vendor.per_plate)} / plate</span>}</div>
      <div className="vendor-includes"><span className="include-icon"><Check size={13} /></span><span>{vendor.inclusions?.slice(0, 2).join(" · ") || "Personalised packages available"}</span></div>
      {!compact && vendor.exclusions?.length > 0 && <div className="hidden-costs"><span>EXTRA / NOT INCLUDED</span><p>{vendor.exclusions.slice(0, 3).join(" · ")}</p></div>}
      <button type="button" className="vendor-detail-trigger" onClick={() => setDetailsOpen(true)}>View details <ArrowRight size={14} /></button>
      <div className="vendor-footer">{vendor.capacity > 0 ? <span className="capacity"><Users size={14} /> Up to {vendor.capacity.toLocaleString("en-IN")}</span> : <span className="capacity"><Sparkles size={14} /> Personalised service</span>}<div className="vendor-actions"><button className="icon-button contact-icon" onClick={() => onContact(vendor, "call")} aria-label="Call vendor"><Phone size={15} /></button><button className="icon-button contact-icon" onClick={() => onContact(vendor, "whatsapp")} aria-label="WhatsApp vendor"><MessageCircle size={15} /></button><button className="btn btn-small btn-outline" onClick={() => onChat(vendor)}><MessageCircle size={14} /> Enquire</button></div></div>
    </div>
    {detailsOpen && <VendorDetails vendor={vendor} saved={saved} onSave={onSave} onChat={onChat} onContact={onContact} onClose={closeDetails} />}
  </article>;
}

function ChatPanel({ token, user, inquiry, onClose }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [socketState, setSocketState] = useState("connecting");
  const [error, setError] = useState("");
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteForm, setQuoteForm] = useState({ title: "", total: "", includes: "", extras: "" });
  const socketRef = useRef(null);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    let active = true;
    let socket;
    request(`/api/inquiries/${inquiry.id}/messages`, { token }).then((items) => { if (active) setMessages(items); }).catch((err) => setError(err.message));
    const timer = window.setTimeout(() => {
      if (!active) return;
      const wsBase = API.replace(/^http/, "ws");
      socket = new WebSocket(`${wsBase}/ws/chat/${inquiry.id}`, ["shadisync"]);
      socketRef.current = socket;
      socket.onopen = () => { if (active && socketRef.current === socket) setSocketState("live"); };
      socket.onclose = () => { if (active && socketRef.current === socket) setSocketState("offline"); };
      socket.onerror = () => { if (active && socketRef.current === socket) setSocketState("offline"); };
      socket.onmessage = (event) => {
        if (!active || socketRef.current !== socket) return;
        try {
          const message = JSON.parse(event.data);
          if (message.error) setError(message.error);
          else setMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
        } catch { setError("Could not read the latest message."); }
      };
    }, 0);
    return () => { active = false; window.clearTimeout(timer); if (socket) socket.close(); };
  }, [inquiry.id, token]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  function send(payload) {
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify(payload));
    else request(`/api/inquiries/${inquiry.id}/messages`, { token, method: "POST", body: JSON.stringify(payload) })
      .then((message) => setMessages((current) => [...current, message])).catch((err) => setError(err.message));
  }
  function submit(event) {
    event.preventDefault();
    if (!text.trim()) return;
    send({ kind: "text", text: text.trim() });
    setText("");
  }
  async function attach(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const data = new FormData(); data.append("file", file); data.append("inquiry_id", String(inquiry.id));
    try {
      const result = await request("/api/chat/upload", { token, method: "POST", body: data });
      send({ kind: "image", image_url: result.image_url });
    } catch (err) { setError(err.message); }
    event.target.value = "";
  }
  function submitQuote(event) {
    event.preventDefault();
    const total = Number(quoteForm.total);
    if (!quoteForm.title.trim() || !Number.isFinite(total) || total <= 0) {
      setError("Add a package name and a total greater than zero.");
      return;
    }
    send({ kind: "quote", quote: {
      title: quoteForm.title.trim(),
      "Package total": total,
      Includes: quoteForm.includes.trim() || "As discussed",
      "Not included": quoteForm.extras.trim() || "Please confirm with vendor",
    } });
    setQuoteForm({ title: "", total: "", includes: "", extras: "" });
    setQuoteOpen(false);
  }
  const otherName = user.role === "vendor" ? inquiry.customer_name || "Your client" : inquiry.vendor_name;
  return <div className="chat-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="chat-window">
      <header className="chat-header"><span className="chat-avatar"><MessageCircle size={18} /></span><div><strong>{otherName}</strong><small><i className={socketState === "live" ? "online-dot" : "offline-dot"} /> {socketState === "live" ? "Live chat" : socketState === "connecting" ? "Connecting…" : "Connection unavailable"}</small></div><button className="icon-button" onClick={onClose}><X size={19} /></button></header>
      <div className="chat-context"><span>{inquiry.category}</span><p>Keep everything about your event in one place. Phone details stay private until you shortlist a vendor.</p></div>
      <div className="chat-messages">
        {messages.length === 0 && <div className="chat-empty"><span>✦</span><strong>Say hello to {otherName}</strong><p>Share your date, guest count, or what you’re dreaming of.</p></div>}
        {messages.map((message, index) => <div key={message.id || `${message.created_at}-${index}`} className={`message-row ${message.sender_id === user.id ? "mine" : ""}`}>
          <div className="message-bubble">
            {message.kind === "image" ? <img className="chat-image" crossOrigin="use-credentials" src={imageUrl(message.image_url)} alt="Shared in chat" /> : message.kind === "quote" ? <div className="quote-card"><span>PRICE QUOTE</span><strong>{message.quote?.title || "Your package"}</strong>{Object.entries(message.quote || {}).filter(([key]) => key !== "title").map(([key, value]) => <div key={key}><span>{key}</span><b>{typeof value === "number" ? money(value) : value}</b></div>)}</div> : <p>{message.text}</p>}
            <small>{message.sender_name} · {message.created_at ? new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Now"}</small>
          </div>
        </div>)}
        <div ref={bottomRef} />
      </div>
      {error && <div className="chat-error">{error}<button onClick={() => setError("")}><X size={13} /></button></div>}
      {quoteOpen && <form className="quote-composer" onSubmit={submitQuote}><div className="quote-composer-head"><strong>Share a package quote</strong><button type="button" className="icon-button" onClick={() => setQuoteOpen(false)}><X size={15} /></button></div><input value={quoteForm.title} onChange={(e) => setQuoteForm({ ...quoteForm, title: e.target.value })} placeholder="Package name" required /><input type="number" min="1" value={quoteForm.total} onChange={(e) => setQuoteForm({ ...quoteForm, total: e.target.value })} placeholder="Total price (₹)" required /><input value={quoteForm.includes} onChange={(e) => setQuoteForm({ ...quoteForm, includes: e.target.value })} placeholder="Included (optional)" /><input value={quoteForm.extras} onChange={(e) => setQuoteForm({ ...quoteForm, extras: e.target.value })} placeholder="Extra costs (optional)" /><button className="btn btn-primary btn-small" type="submit"><Quote size={14} /> Send quote</button></form>}
      <form className="chat-compose" onSubmit={submit}><input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={attach} /><button type="button" className="icon-button" title="Attach image" onClick={() => fileRef.current?.click()}><ImagePlus size={19} /></button>{user.role === "vendor" && <button type="button" className="icon-button" title="Send structured quote" onClick={() => setQuoteOpen(!quoteOpen)}><Quote size={18} /></button>}<input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message..." maxLength={2000} /><button className="send-button" type="submit" disabled={!text.trim()}><Send size={17} /></button></form>
      <div className="chat-encryption"><ShieldCheck size={13} /> Your conversation is private</div>
    </section>
  </div>;
}

function CustomerHome({ user, token, onNavigate, setActiveInquiry, setChatInquiry }) {
  const [vendors, setVendors] = useState([]);
  const [shortlist, setShortlist] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [city, setCity] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [guests, setGuests] = useState(180);
  const [tier, setTier] = useState("Standard");
  const [events, setEvents] = useState([]);
  const [customEvent, setCustomEvent] = useState("");
  const [splits, setSplits] = useState(SPLITS);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [tracker, setTracker] = useState(null);
  const total = guests * TIERS[tier] * Math.max(1, events.length);
  const categories = Object.keys(splits);
  const planned = useMemo(() => Object.fromEntries(categories.map((category) => [category, Math.round(total * splits[category] / 100)])), [categories, splits, total]);
  const actuals = tracker?.actuals || {};
  const quoted = Object.values(actuals).reduce((sum, item) => sum + Number(item.quoted || 0), 0);
  const paid = Object.values(actuals).reduce((sum, item) => sum + Number(item.paid || 0), 0);

  function adjustSplit(category, value) {
    setSplits((current) => {
      const target = Number(value);
      const others = Object.keys(current).filter((item) => item !== category);
      const othersTotal = others.reduce((sum, item) => sum + current[item], 0);
      const points = 100 - target;
      const adjusted = others.map((item) => {
        const raw = othersTotal > 0 ? current[item] * points / othersTotal : points / others.length;
        return { key: item, amount: Math.floor(raw), remainder: raw - Math.floor(raw) };
      });
      const left = points - adjusted.reduce((sum, item) => sum + item.amount, 0);
      const ranked = [...adjusted].sort((a, b) => b.remainder - a.remainder);
      for (let index = 0; index < left; index += 1) ranked[index].amount += 1;
      const amounts = new Map(ranked.map(({ key, amount }) => [key, amount]));
      return Object.fromEntries(Object.keys(current).map((key) => [key, key === category ? target : amounts.get(key)]));
    });
  }

  function toggleEvent(event) {
    if (!events.includes(event) && events.length >= 30) {
      setNotice("You can add up to 30 event types to a plan.");
      return;
    }
    setEvents((list) => {
      if (!list.includes(event)) return [...list, event];
      return list.filter((item) => item !== event);
    });
  }
  function addCustomEvent(event) {
    event.preventDefault();
    const name = customEvent.trim();
    if (!name) return;
    if (events.some((item) => item.toLowerCase() === name.toLowerCase())) {
      setNotice("That event is already in your plan.");
      return;
    }
    if (events.length >= 30) {
      setNotice("You can add up to 30 event types to a plan.");
      return;
    }
    setEvents((current) => [...current, name]);
    setCustomEvent("");
  }

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [vendorData, saved, budgetData, inbox] = await Promise.all([
        request("/api/vendors", { token }), request("/api/shortlist", { token }),
        request("/api/budgets", { token }), request("/api/inquiries", { token }),
      ]);
      setVendors(vendorData); setShortlist(saved); setBudgets(budgetData); setInquiries(inbox);
      setTracker(budgetData[0] || null);
      if (budgetData[0]) {
        const current = budgetData[0];
        setCity(current.city);
        setSelectedDate(current.event_date ?? current.wedding_date);
        setGuests(current.guests);
        setTier(current.tier);
        setEvents(current.events?.length ? current.events : Array.from({ length: current.event_count }, (_, index) => `Event ${index + 1}`));
        if (current.total > 0) setSplits(() => {
          const restored = { ...SPLITS };
          Object.entries(current.allocations || {}).forEach(([key, amount]) => {
            if (key in restored) restored[key] = amount;
          });
          return normalizeSplits(restored);
        });
      }
    } catch (err) { setNotice(err.message); } finally { setLoading(false); }
  }, [token]);
  useEffect(() => { refresh(); }, [refresh]);

  async function toggleSave(vendor) {
    try {
      if (shortlist.some((item) => item.id === vendor.id)) await request(`/api/shortlist/${vendor.id}`, { token, method: "DELETE" });
      else await request(`/api/shortlist/${vendor.id}`, { token, method: "POST" });
      const next = await request("/api/shortlist", { token }); setShortlist(next);
      if (shortlist.some((item) => item.id === vendor.id)) {
        setVendors((items) => items.map((item) => item.id === vendor.id ? { ...item, phone: "", whatsapp: "" } : item));
      } else {
        const revealed = await request(`/api/vendors/${vendor.id}`, { token });
        setVendors((items) => items.map((item) => item.id === vendor.id ? revealed : item));
      }
      setNotice(shortlist.some((item) => item.id === vendor.id) ? "Removed from your shortlist." : "Saved! Vendor contact details are now unlocked.");
    } catch (err) { setNotice(err.message); }
  }
  async function startChat(vendor) {
    try {
      const inquiry = await request("/api/inquiries", { token, method: "POST", body: JSON.stringify({ vendor_id: vendor.id }) });
      setChatInquiry(inquiry);
    } catch (err) { setNotice(err.message); }
  }
  async function contact(vendor, method) {
    const phone = (method === "whatsapp" ? vendor.whatsapp : vendor.phone).replace(/\D/g, "");
    if (!phone) { setNotice("Shortlist this vendor to reveal their contact details."); return; }
    if (method === "call") window.location.href = `tel:${phone}`;
    else window.open(`https://wa.me/${phone}`, "_blank", "noopener,noreferrer");
  }
  function updateTracker(category, field, value) {
    setTracker((current) => {
      const next = { ...current, actuals: { ...(current?.actuals || {}), [category]: { ...(current?.actuals?.[category] || {}), [field]: Number(value) || 0 } } };
      return next;
    });
  }
  async function savePlan() {
    if (!city.trim()) {
      setNotice("Enter the event city before saving this budget.");
      return;
    }
    if (!events.length) {
      setNotice("Choose at least one event type before saving this budget.");
      return;
    }
    setSaving(true); setNotice("");
    try {
      if (tracker?.id) {
        const updated = await request(`/api/budgets/${tracker.id}`, { token, method: "PATCH", body: JSON.stringify({ city: city.trim(), event_date: selectedDate || "", guests, event_count: events.length, events, tier, total, allocations: planned, actuals: tracker.actuals || {} }) });
        setTracker(updated);
      } else {
        const created = await request("/api/budgets", { token, method: "POST", body: JSON.stringify({ city: city.trim(), event_date: selectedDate || "", guests, event_count: events.length, events, tier, total, allocations: planned, actuals: {} }) });
        setTracker(created); setBudgets((items) => [created, ...items]);
      }
      setNotice("Your event plan is saved.");
    } catch (err) { setNotice(err.message); } finally { setSaving(false); }
  }
  const savedIds = new Set(shortlist.map((item) => item.id));

  return <div className="page-content">
    {notice && <div className="notice-banner"><span>{notice}</span><button onClick={() => setNotice("")}><X size={15} /></button></div>}
    <section className="welcome-banner">
      <div className="welcome-copy"><span className="eyebrow"><Sparkles size={13} /> YOUR PLANNING SPACE</span><h2>It’s your day, {user.name.split(" ")[0]}.</h2><p>A little progress today makes for a lot of magic tomorrow.</p><button className="btn btn-light" onClick={() => onNavigate("marketplace")}>Find your dream team <ArrowRight size={15} /></button></div>
      <div className="welcome-art"><span className="art-sun" /><span className="art-flower flower-one">✿</span><span className="art-flower flower-two">✿</span><span className="art-ring">∞</span><span className="art-caption">THE BEAUTIFUL<br />BEGINNING</span></div>
    </section>
    <div className="stats-grid">
      <StatCard label="VENDORS TO EXPLORE" value={vendors.length} note={vendors.length ? "Businesses approved for the marketplace" : "Listings appear as businesses are approved"} icon={Sparkles} tone="rose" />
      <StatCard label="ON YOUR SHORTLIST" value={shortlist.length} note={shortlist.length ? "Your favourites, all together" : "Save the ones you love"} icon={Heart} tone="sage" />
      <StatCard label="BUDGET PLANNED · INR" value={tracker ? money(tracker.total) : "Not yet"} note={tracker ? `${tier} event · ${guests} guests` : "A smart estimate, just for you"} icon={CircleDollarSign} tone="gold" />
      <StatCard label="CONVERSATIONS" value={inquiries.length} note="Your vendor connections" icon={MessageCircle} tone="lavender" />
    </div>
    <div className="content-grid dashboard-content-grid">
      <section className="panel planner-panel">
        <div className="section-heading"><div><span className="eyebrow">A THOUGHTFUL FIRST STEP</span><h2>Build your event budget</h2><p>Get a clear picture of where your celebration spend can go.</p></div><span className="panel-icon"><CircleDollarSign size={19} /></span></div>
        <div className="planner-controls">
          <Field label="Celebration city" required value={city} placeholder="Enter city" onChange={(e) => setCity(e.target.value)} />
          <Field label="Event date" type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} />
          <label className="field"><span>Guest count <b>{guests}</b></span><input type="range" min="1" max="1200" step="1" value={guests} onChange={(e) => setGuests(Number(e.target.value))} /></label>
          <label className="field"><span>Celebration style</span><select value={tier} onChange={(e) => setTier(e.target.value)}>{Object.keys(TIERS).map((name) => <option key={name}>{name}</option>)}</select></label>
        </div>
        <div className="event-picker"><span>WHAT ARE YOU PLANNING?</span>{EVENT_PRESETS.map((event) => <button type="button" key={event} className={events.includes(event) ? "event-on" : ""} onClick={() => toggleEvent(event)}><span>{events.includes(event) ? <Check size={12} /> : <Plus size={12} />}</span>{event}</button>)}{events.filter((event) => !EVENT_PRESETS.includes(event)).map((event) => <button type="button" key={event} className="event-on" onClick={() => toggleEvent(event)}><span><Check size={12} /></span>{event}<X size={12} /></button>)}<form className="custom-event-add" onSubmit={addCustomEvent}><input value={customEvent} onChange={(event) => setCustomEvent(event.target.value)} maxLength={80} placeholder="Add another event type" aria-label="Custom event type" /><button className="btn btn-outline btn-small" type="submit" disabled={!customEvent.trim()}>Add</button></form></div>
        <div className="budget-total"><div><span>ESTIMATED EVENT BUDGET · INR</span><strong>{money(total)}</strong><small>{events.length} event{events.length === 1 ? "" : "s"} · {guests.toLocaleString("en-IN")} guests · {tier} style</small></div><button onClick={savePlan} className="btn btn-primary" disabled={saving || !events.length}>{saving ? "Saving..." : tracker ? "Save changes" : "Save this plan"} <ArrowRight size={15} /></button></div>
        <div className="allocation-list">{categories.map((category) => <div key={category} className="allocation-row"><span>{category}</span><div><input aria-label={`${category} budget share`} type="range" min="0" max="100" value={splits[category]} onChange={(e) => adjustSplit(category, e.target.value)} /></div><strong>{money(planned[category])}</strong></div>)}</div>
      </section>
      <section className="panel tracker-panel">
        <div className="section-heading"><div><span className="eyebrow">KEEP IT ALL IN VIEW</span><h2>Budget tracker</h2><p>All amounts in Indian Rupees (INR). Estimated, quoted, paid. No surprises.</p></div><span className="panel-icon gold-icon"><ClipboardList size={19} /></span></div>
        {tracker ? <>
          <div className="tracker-summary"><div><span>ESTIMATED</span><strong>{money(tracker.total)}</strong></div><div><span>QUOTED</span><strong>{money(quoted)}</strong></div><div><span>PAID</span><strong>{money(paid)}</strong></div></div>
          <div className="tracker-progress"><span style={{ width: `${tracker.total ? Math.min(100, paid / tracker.total * 100) : 0}%` }} /></div>
          <div className="tracker-list">{Object.entries(tracker.allocations || {}).slice(0, 5).map(([category, estimate]) => <div key={category} className="tracker-line"><div><strong>{category}</strong><small>Est. {money(estimate)}</small></div><input aria-label={`${category} quoted amount`} type="number" placeholder="Quoted" value={actuals[category]?.quoted ?? ""} onChange={(e) => updateTracker(category, "quoted", e.target.value)} /><input aria-label={`${category} paid amount`} type="number" placeholder="Paid" value={actuals[category]?.paid ?? ""} onChange={(e) => updateTracker(category, "paid", e.target.value)} /></div>)}</div>
          <div className="balance-due"><span>Balance due</span><strong>{money(Math.max(0, quoted - paid))}</strong></div><button className="btn btn-outline btn-wide tracker-save" onClick={savePlan} disabled={saving}>Update tracker <CheckCheck size={15} /></button>
        </> : <div className="empty-state"><span className="empty-icon"><ClipboardList size={20} /></span><strong>Your budget, beautifully organised.</strong><p>Build your estimate and save it to start tracking vendor quotes and payments.</p><button className="text-button" onClick={() => document.querySelector(".planner-panel")?.scrollIntoView({ behavior: "smooth" })}>Create your first budget <ArrowDown size={14} /></button></div>}
      </section>
    </div>
    <section className="vendors-section"><div className="section-heading section-heading-row"><div><span className="eyebrow">LOCAL BUSINESSES</span><h2>Meet your event vendors</h2></div><button className="text-button" onClick={() => onNavigate("marketplace")}>Explore marketplace <ArrowRight size={15} /></button></div>
      {loading ? <div className="loading-state">Loading vendors...</div> : vendors.length ? <div className="vendor-grid">{vendors.slice(0, 3).map((vendor) => <VendorCard key={vendor.id} vendor={vendor} saved={savedIds.has(vendor.id)} onSave={toggleSave} onChat={startChat} onContact={contact} />)}</div> : <div className="empty-state vendor-empty"><span className="empty-icon"><MapPin size={20} /></span><strong>New vendors are on their way.</strong><p>Approved local businesses will appear here as they join Yaygenda.</p></div>}
    </section>
  </div>;
}

function Marketplace({ token, onChat, onNotice }) {
  const [vendors, setVendors] = useState([]);
  const [saved, setSaved] = useState([]);
  const [category, setCategory] = useState("");
  const [city, setCity] = useState("");
  const [eventType, setEventType] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [price, setPrice] = useState("");
  const [search, setSearch] = useState("");
  const [minCapacity, setMinCapacity] = useState("");
  const [loading, setLoading] = useState(false);
  const hasFilters = Boolean(category || city || eventType || minPrice || price || search || minCapacity);
  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (city) params.set("city", city);
    if (eventType.trim()) params.set("event_type", eventType.trim());
    if (minPrice) params.set("min_price", minPrice);
    if (price) params.set("max_price", price);
    if (search) params.set("search", search);
    if (minCapacity) params.set("min_capacity", minCapacity);
    return params.toString();
  }, [category, city, eventType, minPrice, price, search, minCapacity]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.all([request(`/api/vendors${query ? `?${query}` : ""}`, { token }), request("/api/shortlist", { token })])
      .then(([items, favorites]) => { if (live) { setVendors(items); setSaved(favorites); } })
      .catch((err) => onNotice(err.message)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [query, token, onNotice]);
  async function toggle(vendor) {
    const exists = saved.some((item) => item.id === vendor.id);
    try {
      await request(`/api/shortlist/${vendor.id}`, { token, method: exists ? "DELETE" : "POST" });
      setSaved((items) => exists ? items.filter((item) => item.id !== vendor.id) : [...items, vendor]);
      if (exists) {
        setVendors((items) => items.map((item) => item.id === vendor.id ? { ...item, phone: "", whatsapp: "" } : item));
      } else {
        const revealed = await request(`/api/vendors/${vendor.id}`, { token });
        setVendors((items) => items.map((item) => item.id === vendor.id ? revealed : item));
        setSaved((items) => items.map((item) => item.id === vendor.id ? revealed : item));
      }
      onNotice(exists ? "Removed from shortlist." : "Saved to your shortlist. Direct contact is now available.");
    } catch (err) { onNotice(err.message); }
  }
  async function contact(vendor, method) {
    if (!saved.some((item) => item.id === vendor.id)) { onNotice("Shortlist this vendor to unlock direct contact details."); return; }
    const phone = (method === "call" ? vendor.phone : vendor.whatsapp).replace(/\D/g, "");
    if (phone && method === "call") window.location.href = `tel:${phone}`;
    else if (phone) window.open(`https://wa.me/${phone}`, "_blank", "noopener,noreferrer");
    else onNotice("This vendor has not added contact details yet.");
  }
  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">GOOD PEOPLE MAKE GREAT CELEBRATIONS</span><h2>Find the ones who <em>get you.</em></h2><p>Browse approved local businesses, compare what matters, and keep every cost clear.</p></div>
    <section className="filter-bar">
      <label className="search-field"><Search size={18} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Try “garden venue” or “candid photos”" /></label>
      <label className="filter-select"><span>CATEGORY</span><select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label className="filter-select"><span>CITY OR AREA</span><input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Any city" /></label>
      <label className="filter-select"><span>EVENT TYPE</span><input list="market-event-types" value={eventType} onChange={(e) => setEventType(e.target.value)} placeholder="Birthday, wedding..." /><datalist id="market-event-types">{EVENT_PRESETS.map((event) => <option key={event} value={event} />)}</datalist></label>
      <label className="filter-select"><span>MIN. STARTING PRICE</span><select value={minPrice} onChange={(e) => setMinPrice(e.target.value)}><option value="">No minimum</option><option value="25000">₹25k+</option><option value="75000">₹75k+</option><option value="200000">₹2L+</option><option value="500000">₹5L+</option></select></label>
      <label className="filter-select price-max-filter"><span>MAX. STARTING PRICE</span><select value={price} onChange={(e) => setPrice(e.target.value)}><option value="">Any budget</option><option value="25000">Under ₹25k</option><option value="75000">Under ₹75k</option><option value="200000">Under ₹2L</option><option value="500000">Under ₹5L</option></select></label>
      <label className="filter-select capacity-filter"><span>MIN. CAPACITY</span><input type="number" min="0" value={minCapacity} onChange={(e) => setMinCapacity(e.target.value)} placeholder="Any size" /></label>
    </section>
    <div className="market-results-head"><div><span className="result-count">{vendors.length}</span> lovely vendors {category && <span>in {category}</span>} {city && <span>near {city}</span>} {eventType && <span>for {eventType}</span>}</div><button className="filter-sort"><SlidersHorizontal size={15} /> Thoughtfully sorted <ChevronDown size={14} /></button></div>
    {loading ? <div className="loading-state">Loading vendors...</div> : vendors.length ? <div className="vendor-grid marketplace-grid">{vendors.map((vendor) => <VendorCard key={vendor.id} vendor={vendor} saved={saved.some((item) => item.id === vendor.id)} onSave={toggle} onChat={onChat} onContact={contact} />)}</div> : <div className="empty-state"><span className="empty-icon"><Search size={21} /></span><strong>{hasFilters ? "No vendors match these filters." : "No vendors in the marketplace yet."}</strong><p>{hasFilters ? "Try broadening your search or exploring another city." : "New listings appear after businesses complete registration and pass review."}</p>{hasFilters && <button className="text-button" onClick={() => { setCategory(""); setCity(""); setEventType(""); setMinPrice(""); setPrice(""); setSearch(""); setMinCapacity(""); }}>Clear all filters <X size={14} /></button>}</div>}
  </div>;
}

function ShortlistPage({ token, onChat, onNotice }) {
  const [vendors, setVendors] = useState([]);
  useEffect(() => { request("/api/shortlist", { token }).then(setVendors).catch((err) => onNotice(err.message)); }, [token, onNotice]);
  async function remove(vendor) {
    try { await request(`/api/shortlist/${vendor.id}`, { token, method: "DELETE" }); setVendors((items) => items.filter((item) => item.id !== vendor.id)); }
    catch (err) { onNotice(err.message); }
  }
  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">THE ONES THAT MADE YOU SMILE</span><h2>Your little list of <em>possibilities.</em></h2><p>Compare your favourites side by side. Their phone and WhatsApp details are unlocked here.</p></div>
    {vendors.length > 1 && <section className="panel compare-panel"><div className="section-heading"><div><span className="eyebrow">A CLEARER PICTURE</span><h2>Compare your favourites</h2></div><span className="compare-count">{vendors.length} saved</span></div><div className="compare-table"><div className="compare-row compare-header"><span>DETAIL</span>{vendors.slice(0, 4).map((v) => <strong key={v.id}>{v.business_name}</strong>)}</div>{[["Category", (v) => v.category], ["Starting price", (v) => money(v.min_price)], ["Per plate", (v) => v.per_plate ? money(v.per_plate) : "—"], ["Capacity", (v) => v.capacity ? v.capacity.toLocaleString("en-IN") : "Personal service"], ["Location", (v) => `${v.area}, ${v.city}`], ["Included", (v) => v.inclusions?.slice(0, 2).join(", ")], ["Extra costs", (v) => v.exclusions?.slice(0, 2).join(", ")]].map(([label, fn]) => <div className="compare-row" key={label}><span>{label}</span>{vendors.slice(0, 4).map((v) => <span key={v.id}>{fn(v)}</span>)}</div>)}</div></section>}
    {vendors.length ? <><div className="section-heading section-heading-row shortlist-heading"><div><span className="eyebrow">YOUR SAVED VENDORS</span><h2>Keep the conversation going</h2></div><span className="compare-count">{vendors.length} saved</span></div><div className="vendor-grid">{vendors.map((vendor) => <VendorCard key={vendor.id} vendor={vendor} saved onSave={remove} onChat={onChat} onContact={(v, method) => { const phone = (method === "call" ? v.phone : v.whatsapp).replace(/\D/g, ""); if (phone && method === "call") window.location.href = `tel:${phone}`; else if (phone) window.open(`https://wa.me/${phone}`, "_blank", "noopener,noreferrer"); else onNotice("This vendor has not added contact details yet."); }} />)}</div></> : <div className="empty-state"><span className="empty-icon"><Heart size={21} /></span><strong>Your favourites will feel right at home here.</strong><p>Explore the marketplace and save vendors you’d love to meet.</p><button className="text-button" onClick={() => onNotice("Choose “Find vendors” from your workspace menu.")}>Find your first favourite <ArrowRight size={14} /></button></div>}
  </div>;
}

function BudgetPage({ token, onNotice }) {
  const [budgets, setBudgets] = useState([]);
  const [active, setActive] = useState(null);
  const [quoteEdits, setQuoteEdits] = useState({});
  const [paidEdits, setPaidEdits] = useState({});
  useEffect(() => { request("/api/budgets", { token }).then((items) => { setBudgets(items); setActive(items[0] || null); }).catch((err) => onNotice(err.message)); }, [token, onNotice]);
  useEffect(() => { setQuoteEdits({}); setPaidEdits({}); }, [active?.id]);
  const rows = Object.entries(active?.allocations || {});
  const sumField = (field) => rows.reduce((sum, [key]) => sum + Number(active?.actuals?.[key]?.[field] || 0), 0);
  async function save() {
    if (!active) return;
    const actuals = { ...(active.actuals || {}) };
    rows.forEach(([key]) => { actuals[key] = { ...(actuals[key] || {}), ...(quoteEdits[key] !== undefined ? { quoted: Number(quoteEdits[key]) || 0 } : {}), ...(paidEdits[key] !== undefined ? { paid: Number(paidEdits[key]) || 0 } : {}) }; });
    try { const updated = await request(`/api/budgets/${active.id}`, { token, method: "PATCH", body: JSON.stringify({ actuals }) }); setActive(updated); setBudgets((items) => items.map((item) => item.id === updated.id ? updated : item)); onNotice("Budget tracker updated."); }
    catch (err) { onNotice(err.message); }
  }
  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">EVERY RUPEE, IN ITS RIGHT PLACE</span><h2>Your budget, <em>without the guesswork.</em></h2><p>A living picture of your estimates, vendor quotes, payments, and what’s still due.</p></div>
    {budgets.length > 0 && <div className="budget-select-row"><span>PLAN</span><select value={active?.id || ""} onChange={(e) => setActive(budgets.find((item) => item.id === Number(e.target.value)))}>{budgets.map((item) => <option key={item.id} value={item.id}>{item.city} · {(item.event_date ?? item.wedding_date) || "Date to be decided"} · {money(item.total)}</option>)}</select></div>}
    {active ? <div className="budget-page-grid"><section className="panel full-budget-panel"><div className="section-heading section-heading-row"><div><span className="eyebrow">YOUR {active.tier.toUpperCase()} EVENT</span><h2>{money(active.total)} <span className="muted-heading">estimated total</span></h2><p>{active.city} · {(active.event_date ?? active.wedding_date) || "Date to be decided"} · {active.guests.toLocaleString("en-IN")} guests · {(active.events || []).join(", ") || `${active.event_count} events`}</p></div><span className="panel-icon"><CircleDollarSign size={20} /></span></div>
      <div className="budget-tracker-grid"><div><span>ESTIMATED</span><strong>{money(active.total)}</strong></div><div><span>VENDOR QUOTES</span><strong>{money(sumField("quoted"))}</strong></div><div><span>PAID TO DATE</span><strong>{money(sumField("paid"))}</strong></div><div><span>BALANCE DUE</span><strong>{money(Math.max(0, sumField("quoted") - sumField("paid")))}</strong></div></div>
      <div className="budget-table"><div className="budget-table-row budget-table-head"><span>CATEGORY</span><span>ESTIMATED</span><span>QUOTED</span><span>PAID</span><span>BALANCE</span></div>{rows.map(([category, amount]) => { const quote = Number(quoteEdits[category] ?? active.actuals?.[category]?.quoted ?? 0); const paid = Number(paidEdits[category] ?? active.actuals?.[category]?.paid ?? 0); return <div key={category} className="budget-table-row"><strong>{category}</strong><span>{money(amount)}</span><input type="number" value={quoteEdits[category] ?? active.actuals?.[category]?.quoted ?? ""} placeholder="Add quote" onChange={(e) => setQuoteEdits((x) => ({ ...x, [category]: e.target.value }))} /><input type="number" value={paidEdits[category] ?? active.actuals?.[category]?.paid ?? ""} placeholder="Add payment" onChange={(e) => setPaidEdits((x) => ({ ...x, [category]: e.target.value }))} /><strong>{money(Math.max(0, quote - paid))}</strong></div>; })}</div>
      <button className="btn btn-primary" onClick={save}>Save tracker updates <CheckCheck size={15} /></button>
    </section></div> : <div className="empty-state"><span className="empty-icon"><CircleDollarSign size={21} /></span><strong>Your first budget is waiting to take shape.</strong><p>Head to Overview and use the smart budget estimator to make a plan.</p></div>}
  </div>;
}

function InboxPage({ token, user, onNotice, onChat, onNavigate, vendorMode = false }) {
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(() => request("/api/inquiries", { token }).then(setInquiries).catch((err) => onNotice(err.message)).finally(() => setLoading(false)), [token, onNotice]);
  useEffect(() => { refresh(); }, [refresh]);
  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">{vendorMode ? "YOUR NEXT GREAT BOOKING" : "ALL YOUR LOVELY CONVERSATIONS"}</span><h2>{vendorMode ? "Your leads, all in one place." : <>A good plan starts with <em>a hello.</em></>}</h2><p>{vendorMode ? "Get to know clients, answer their questions, and send thoughtful quotes." : "Keep every conversation with your event team close at hand."}</p></div>
    <div className="panel inbox-panel"><div className="inbox-header"><div><h2>{vendorMode ? "Lead inbox" : "Your messages"}</h2><p>{inquiries.length} {inquiries.length === 1 ? "conversation" : "conversations"}</p></div><span className="panel-icon"><MessageCircle size={19} /></span></div>
      {loading ? <div className="loading-state">Loading your inbox...</div> : inquiries.length ? inquiries.map((item) => <button key={item.id} className="inbox-row" onClick={() => onChat(item)}><span className="inbox-avatar">{vendorMode ? item.customer_name?.slice(0, 1) : item.vendor_name?.slice(0, 1)}</span><span className="inbox-copy"><strong>{vendorMode ? item.customer_name : item.vendor_name}</strong><small>{vendorMode ? item.category : `${item.category} · Vendor conversation`}</small></span><span className="inbox-status"><i /> Ready to chat</span><ArrowRight size={16} /></button>) : <div className="empty-state inbox-empty"><span className="empty-icon"><MessageCircle size={21} /></span><strong>{vendorMode ? "Your next great connection starts here." : "No messages just yet."}</strong><p>{vendorMode ? "Once a client reaches out, you’ll find their conversation and lead here." : "When you enquire with an event vendor, your conversation will appear right here."}</p><button className="btn btn-small btn-outline" onClick={() => onNavigate(vendorMode ? "portal" : "marketplace")}>{vendorMode ? "Update your business profile" : "Explore event vendors"} <ArrowRight size={14} /></button></div>}
    </div>
  </div>;
}

function VendorPortal({ token, onNotice, onChat }) {
  const [profile, setProfile] = useState(null);
  const [leads, setLeads] = useState([]);
  const [form, setForm] = useState({ business_name: "", category: "", description: "", city: "", area: "", location_address: "", latitude: "", longitude: "", location_visible: false, phone: "", whatsapp: "", min_price: 0, max_price: 0, per_plate: 0, capacity: 0, inclusions: "", exclusions: "", event_types: [] });
  const [customEventType, setCustomEventType] = useState("");
  const [date, setDate] = useState("");
  const [blocked, setBlocked] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [vendor, inquiries, dates] = await Promise.all([request("/api/vendors/mine", { token }), request("/api/inquiries", { token }), request("/api/vendors/mine/availability", { token })]);
      setProfile(vendor); setLeads(inquiries); setBlocked(dates.blocked_dates);
      if (vendor) setForm({ ...vendor, latitude: vendor.latitude ?? "", longitude: vendor.longitude ?? "", inclusions: vendor.inclusions.join(", "), exclusions: vendor.exclusions.join(", "), event_types: vendor.event_types || [] });
    } catch (err) { onNotice(err.message); }
  }, [token, onNotice]);
  useEffect(() => { load(); }, [load]);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  function toggleEventType(eventType) {
    setForm((current) => {
      const selected = current.event_types || [];
      return { ...current, event_types: selected.includes(eventType) ? selected.filter((item) => item !== eventType) : [...selected, eventType] };
    });
  }
  function addCustomEventType(event) {
    event.preventDefault();
    const name = customEventType.trim();
    if (!name) return;
    if ((form.event_types || []).some((item) => item.toLowerCase() === name.toLowerCase())) {
      onNotice("That event type is already listed.");
      return;
    }
    if ((form.event_types || []).length >= 30) {
      onNotice("You can list up to 30 event types.");
      return;
    }
    setForm((current) => ({ ...current, event_types: [...(current.event_types || []), name] }));
    setCustomEventType("");
  }
  function useCurrentLocation() {
    if (!navigator.geolocation) {
      onNotice("Location sharing is not supported by this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => setForm((value) => ({ ...value, latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) })),
      () => onNotice("Location access was unavailable. You can enter the address manually."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }
  async function save(event) {
    event.preventDefault(); setBusy(true);
    const payload = { ...form, latitude: form.latitude === "" ? null : Number(form.latitude), longitude: form.longitude === "" ? null : Number(form.longitude), min_price: Number(form.min_price), max_price: Number(form.max_price), per_plate: Number(form.per_plate), capacity: Number(form.capacity), inclusions: form.inclusions.split(",").map((x) => x.trim()).filter(Boolean), exclusions: form.exclusions.split(",").map((x) => x.trim()).filter(Boolean) };
    try { const vendor = await request("/api/vendors/mine", { token, method: "POST", body: JSON.stringify(payload) }); setProfile(vendor); onNotice(vendor.status === "approved" ? "Your business profile is updated." : "Profile saved. It will appear in the marketplace after approval."); }
    catch (err) { onNotice(err.message); } finally { setBusy(false); }
  }
  async function upload(event) {
    const files = [...event.target.files || []].slice(0, 10);
    if (!files.length) return;
    const data = new FormData(); files.forEach((file) => data.append("files", file));
    try { await request("/api/vendors/mine/media", { token, method: "POST", body: data }); onNotice(`${files.length} photo${files.length > 1 ? "s" : ""} added to your gallery.`); await load(); }
    catch (err) { onNotice(err.message); }
    event.target.value = "";
  }
  async function blockDay(event) {
    event.preventDefault();
    try { const response = await request("/api/vendors/mine/availability", { token, method: "POST", body: JSON.stringify({ date }) }); setBlocked(response.blocked_dates); setDate(""); }
    catch (err) { onNotice(err.message); }
  }
  async function unblockDay(day) {
    try { const response = await request(`/api/vendors/mine/availability/${day}`, { token, method: "DELETE" }); setBlocked(response.blocked_dates); }
    catch (err) { onNotice(err.message); }
  }
  return <div className="page-content vendor-portal-page">
    <div className="marketplace-intro"><span className="eyebrow">YOUR BUSINESS, BEAUTIFULLY PRESENTED</span><h2>Make room for <em>the right kind of magic.</em></h2><p>Tell clients what you do best, show off your work, and turn enquiries into celebrations.</p></div>
    {profile && <div className={`vendor-status-banner ${profile.status}`}><span className="status-icon">{profile.status === "approved" ? <BadgeCheck size={18} /> : <Clock3 size={18} />}</span><div><strong>{profile.status === "approved" ? "You’re live in the marketplace" : profile.status === "rejected" ? "Profile needs a little attention" : "Your profile is awaiting approval"}</strong><p>{profile.status === "approved" ? "Clients can now find and shortlist your business." : "An admin will review your business details before they appear publicly."}</p></div>{profile.is_verified && <span className="verified-tag"><BadgeCheck size={13} /> VERIFIED</span>}</div>}
    <div className="vendor-portal-grid">
      <section className="panel vendor-form-panel"><div className="section-heading"><div><span className="eyebrow">THE ESSENTIALS</span><h2>Your business profile</h2><p>Make it easy for clients to find you.</p></div><span className="panel-icon"><LayoutDashboard size={19} /></span></div>
        <form onSubmit={save} className="vendor-form">
          <Field label="Business name" required value={form.business_name} onChange={set("business_name")} placeholder="Business name" />
          <label className="field"><span>Category</span><select required value={form.category} onChange={set("category")}><option value="" disabled>Select a category</option>{CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></label>
          <Field label="Description" value={form.description} onChange={set("description")} placeholder="Tell clients what makes you special..." />
          <div className="event-picker vendor-event-picker"><span>EVENTS YOU SERVE (OPTIONAL)</span>{EVENT_PRESETS.map((event) => <button type="button" key={event} className={(form.event_types || []).includes(event) ? "event-on" : ""} onClick={() => toggleEventType(event)}><span>{(form.event_types || []).includes(event) ? <Check size={12} /> : <Plus size={12} />}</span>{event}</button>)}{(form.event_types || []).filter((event) => !EVENT_PRESETS.includes(event)).map((event) => <button type="button" key={event} className="event-on" onClick={() => toggleEventType(event)}><span><Check size={12} /></span>{event}<X size={12} /></button>)}<form className="custom-event-add" onSubmit={addCustomEventType}><input value={customEventType} onChange={(event) => setCustomEventType(event.target.value)} maxLength={80} placeholder="Add a custom event type" aria-label="Custom event type offered" /><button className="btn btn-outline btn-small" type="submit" disabled={!customEventType.trim()}>Add</button></form><small className="event-coverage-hint">Leave all unselected if your services fit every event.</small></div>
          <div className="form-row"><Field label="City" required value={form.city} onChange={set("city")} placeholder="Enter city" /><Field label="Area" value={form.area} onChange={set("area")} placeholder="Enter area" /></div>
          <div className="location-editor">
            <div className="location-editor-heading"><MapPin size={17} /><div><strong>Business location</strong><small>City and area appear in your listing. Exact location is optional.</small></div></div>
            <Field label="Street address or venue" value={form.location_address} onChange={set("location_address")} placeholder="Add your business address" />
            <div className="form-row"><Field label="Latitude" type="number" step="any" value={form.latitude} onChange={set("latitude")} placeholder="Optional" /><Field label="Longitude" type="number" step="any" value={form.longitude} onChange={set("longitude")} placeholder="Optional" /></div>
            <button type="button" className="btn btn-outline btn-small location-button" onClick={useCurrentLocation}><LocateFixed size={14} /> Use my current location</button>
            <label className="location-publish-toggle"><input type="checkbox" checked={form.location_visible} onChange={(event) => setForm((value) => ({ ...value, location_visible: event.target.checked }))} /><span>Show this exact location on my public listing</span></label>
          </div>
          <div className="form-row"><Field label="Phone" value={form.phone} onChange={set("phone")} placeholder="+91 ..." /><Field label="WhatsApp" value={form.whatsapp} onChange={set("whatsapp")} placeholder="+91 ..." /></div>
          <div className="form-row"><Field label="Starting price (₹)" type="number" min="0" value={form.min_price} onChange={set("min_price")} /><Field label="Maximum price (₹)" type="number" min="0" value={form.max_price} onChange={set("max_price")} /></div>
          <div className="form-row"><Field label="Per-plate price (₹)" type="number" min="0" value={form.per_plate} onChange={set("per_plate")} /><Field label="Guest capacity" type="number" min="0" value={form.capacity} onChange={set("capacity")} /></div>
          <Field label="What’s included (comma separated)" value={form.inclusions} onChange={set("inclusions")} placeholder="Setup, delivery, service team" />
          <Field label="Extra / hidden costs to plan for" value={form.exclusions} onChange={set("exclusions")} placeholder="GST, travel, overtime..." />
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving..." : profile ? "Save profile changes" : "Submit for approval"} <ArrowRight size={15} /></button>
        </form>
      </section>
      <div className="portal-side-column">
        <section className="panel gallery-panel"><div className="section-heading section-heading-row"><div><span className="eyebrow">SHOW THEM YOUR WORLD</span><h2>Photo gallery</h2></div><Camera size={19} className="muted-icon" /></div><p className="panel-description">Add up to 10 photos or short videos (JPG, PNG, WebP, MP4, WebM; max 5 MB each).</p><label className="upload-zone"><ImagePlus size={21} /><strong>Choose your gallery files</strong><small>Photos and short video clips · 5 MB max each</small><input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" multiple onChange={upload} disabled={!profile} /></label>{!profile && <small className="upload-hint">Save your profile to add media.</small>}{profile?.photos?.length > 0 && <div className="gallery-grid">{profile.photos.map((photo) => /\.(mp4|webm)$/i.test(photo) ? <video src={imageUrl(photo)} key={photo} controls muted /> : <img src={imageUrl(photo)} key={photo} alt="Vendor gallery" />)}</div>}</section>
        <section className="panel availability-panel"><div className="section-heading section-heading-row"><div><span className="eyebrow">PLAN YOUR BOOKINGS</span><h2>Availability</h2></div><CalendarDays size={19} className="muted-icon" /></div><p className="panel-description">Block dates when you’re already booked. Remove a date to open it again.</p><form className="availability-form" onSubmit={blockDay}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /><button className="btn btn-primary btn-small" disabled={!profile}>Block date</button></form><div className="blocked-list">{blocked.length ? blocked.sort().map((day) => <span key={day}>{new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}<button onClick={() => unblockDay(day)} title="Unblock date"><X size={13} /></button></span>) : <small>No dates blocked yet.</small>}</div></section>
        <section className="panel leads-preview"><div className="section-heading section-heading-row"><div><span className="eyebrow">DON’T MISS A HELLO</span><h2>Latest enquiries</h2></div><span className="lead-count">{leads.length}</span></div>{leads.slice(0, 3).map((lead) => <button className="lead-mini" key={lead.id} onClick={() => onChat(lead)}><span className="inbox-avatar">{lead.customer_name?.slice(0, 1)}</span><span><strong>{lead.customer_name}</strong><small>{lead.category}</small></span><ArrowRight size={15} /></button>)}{!leads.length && <p className="panel-description">Your next couple conversation will show up here.</p>}</section>
      </div>
    </div>
  </div>;
}

function AdminPage({ token, onNotice }) {
  const [stats, setStats] = useState({ users: 0, vendors: 0, inquiries: 0, pending: 0 });
  const [vendors, setVendors] = useState([]);
  const [status, setStatus] = useState("pending");
  const [busyId, setBusyId] = useState(null);
  const refresh = useCallback(async () => {
    try { const [statsData, vendorData] = await Promise.all([request("/api/admin/stats", { token }), request(`/api/admin/vendors?status=${status}`, { token })]); setStats(statsData); setVendors(vendorData); }
    catch (err) { onNotice(err.message); }
  }, [token, status, onNotice]);
  useEffect(() => { refresh(); }, [refresh]);
  async function review(vendor, nextStatus, verified) {
    setBusyId(vendor.id);
    try { await request(`/api/admin/vendors/${vendor.id}`, { token, method: "PATCH", body: JSON.stringify({ status: nextStatus, is_verified: verified }) }); onNotice(`${vendor.business_name} marked ${nextStatus}.`); await refresh(); }
    catch (err) { onNotice(err.message); } finally { setBusyId(null); }
  }
  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">A HEALTHY MARKETPLACE STARTS WITH TRUST</span><h2>Good people, <em>good work.</em></h2><p>Review new vendors, keep standards high, and help clients find a team they can trust.</p></div>
    <div className="stats-grid admin-stats"><StatCard label="TOTAL USERS" value={stats.users} note="Event planners, vendors, and admins" icon={Users} tone="rose" /><StatCard label="REGISTERED VENDORS" value={stats.vendors} note="Across all categories" icon={Camera} tone="sage" /><StatCard label="OPEN INQUIRIES" value={stats.inquiries} note="Client-to-vendor connections" icon={MessageCircle} tone="gold" /><StatCard label="NEEDS YOUR REVIEW" value={stats.pending} note="Waiting for approval" icon={ShieldCheck} tone="lavender" /></div>
    <section className="panel approvals-panel"><div className="section-heading section-heading-row"><div><span className="eyebrow">THE PEOPLE BEHIND THE CELEBRATIONS</span><h2>Vendor applications</h2><p>Check the details before giving someone the verified badge.</p></div><span className="panel-icon"><ShieldCheck size={19} /></span></div>
      <div className="approval-tabs">{["pending", "approved", "rejected"].map((item) => <button key={item} className={status === item ? "selected" : ""} onClick={() => setStatus(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
      {vendors.length ? <div className="approval-list">{vendors.map((vendor) => <article key={vendor.id} className="approval-card"><div className="approval-main"><span className="approval-avatar">{vendor.business_name.slice(0, 1)}</span><div><div className="approval-name">{vendor.business_name}{vendor.is_verified && <BadgeCheck size={15} className="verified-mark" />}</div><small>{vendor.category} · {vendor.area}, {vendor.city}</small><p>{vendor.description}</p><div className="approval-meta"><span>{money(vendor.min_price)} – {money(vendor.max_price)}</span><span>{vendor.phone}</span><span>{vendor.inclusions?.slice(0, 2).join(" · ")}</span></div>{vendor.exclusions?.length > 0 && <div className="approval-costs"><b>TRANSPARENT EXTRAS:</b> {vendor.exclusions.join(" · ")}</div>}</div></div><div className="approval-actions">{status !== "approved" && <button className="btn btn-primary btn-small" disabled={busyId === vendor.id} onClick={() => review(vendor, "approved", true)}><Check size={14} /> Approve & verify</button>}{status === "approved" && <button className="btn btn-outline btn-small" disabled={busyId === vendor.id} onClick={() => review(vendor, "approved", !vendor.is_verified)}>{vendor.is_verified ? "Remove verified badge" : "Mark verified"}</button>}{status !== "rejected" && <button className="text-button reject-button" disabled={busyId === vendor.id} onClick={() => review(vendor, "rejected", false)}>Decline</button>}</div></article>)}</div> : <div className="empty-state"><span className="empty-icon"><Check size={21} /></span><strong>All caught up.</strong><p>No {status} vendor applications at the moment.</p></div>}
    </section>
  </div>;
}

function AccountSecurity({ token, user, onUserUpdate, onLogout }) {
  const [phone, setPhone] = useState(user.phone || "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendCode(event) {
    event.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const result = await request("/api/auth/phone/start", {
        token,
        method: "POST",
        body: JSON.stringify({ phone, password }),
      });
      setCodeSent(true);
      setInfo(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const updatedUser = await request("/api/auth/phone/verify", {
        token,
        method: "POST",
        body: JSON.stringify({ code }),
      });
      onUserUpdate(updatedUser);
      setCodeSent(false);
      setPassword("");
      setCode("");
      setInfo("Your mobile number is verified for password recovery.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const result = await request("/api/auth/phone/start", {
        token,
        method: "POST",
        body: JSON.stringify({ phone, password }),
      });
      setInfo(result.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="page-content">
    <div className="marketplace-intro"><span className="eyebrow">KEEP YOUR ACCOUNT WITH YOU</span><h2>Account <em>security.</em></h2><p>Verify a mobile number so you can securely reset your password if you forget it.</p></div>
    <section className="panel account-security-panel">
      <div className="section-heading"><div><span className="eyebrow">PASSWORD RECOVERY</span><h2>Your mobile number</h2><p>{user.phone_verified ? `Verified number: ${user.phone}` : "No verified mobile is linked to your account yet."}</p></div><span className="panel-icon"><ShieldCheck size={19} /></span></div>
      <form className="account-security-form" onSubmit={codeSent ? verifyCode : sendCode}>
        <Field label="Mobile number (E.164 format)" type="tel" required pattern="^\+[1-9]\d{7,14}$" value={phone} disabled={codeSent} onChange={(event) => setPhone(event.target.value)} placeholder="+919876543210" />
        {!codeSent && <Field label="Current password" type="password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Confirm it’s you" />}
        {codeSent && <Field label="Verification code" type="text" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4,10}" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Enter the code" />}
        {error && <div className="form-error" role="alert">{error}</div>}
        {info && <div className="form-success" role="status">{info}</div>}
        <button className="btn btn-primary" disabled={busy}>{busy ? "One moment..." : codeSent ? "Verify mobile number" : "Send verification code"} <ArrowRight size={15} /></button>
        {codeSent && <button className="auth-inline-action" type="button" disabled={busy} onClick={resendCode}>Resend code</button>}
        <p className="account-security-note">Your mobile number is used for account recovery, not shown on your vendor listing.</p>
        <button className="btn btn-outline account-logout" type="button" onClick={onLogout}><LogOut size={15} /> Sign out</button>
      </form>
    </section>
  </div>;
}

export default function App() {
  const [auth, setAuth] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authMode, setAuthMode] = useState(() => window.location.pathname === "/register" ? "register" : "login");
  const [page, setPage] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const [chatInquiry, setChatInquiry] = useState(null);
  const noticeTimer = useRef(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const authCheckTimeout = window.setTimeout(() => controller.abort(), 8000);
    localStorage.removeItem("shadisync-auth");
    request("/api/auth/me", { signal: controller.signal }).then((user) => {
      if (active) {
        setAuth({ user });
        setAuthError("");
      }
    }).catch((error) => {
      if (!active) return;
      setAuth(null);
      if (error.status !== 401) setAuthError("Unable to verify your session. Check that the Yaygenda API is running, then try again.");
    }).finally(() => {
      window.clearTimeout(authCheckTimeout);
      if (active) setAuthReady(true);
    });
    return () => { active = false; window.clearTimeout(authCheckTimeout); controller.abort(); };
  }, []);
  useEffect(() => {
    function syncAuthMode() {
      setAuthMode(window.location.pathname === "/register" ? "register" : "login");
    }
    window.addEventListener("popstate", syncAuthMode);
    return () => window.removeEventListener("popstate", syncAuthMode);
  }, []);
  function navigateAuth(mode) {
    const path = mode === "register" ? "/register" : "/login";
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setAuthMode(mode);
  }
  function login(result) {
    const next = { user: result.user };
    setAuthError("");
    localStorage.removeItem("shadisync-auth");
    window.history.replaceState({}, "", "/");
    setAuthMode("login");
    setPage("");
    setAuth(next);
  }
  function logout() {
    request("/api/auth/logout", { method: "POST" }).then(() => {
      localStorage.removeItem("shadisync-auth");
      navigateAuth("login");
      setPage("");
      setAuth(null);
      setChatInquiry(null);
    }).catch((err) => notice(err.message));
  }
  const notice = useCallback((message) => { setToastMessage(message); window.clearTimeout(noticeTimer.current); noticeTimer.current = window.setTimeout(() => setToastMessage(""), 4200); }, []);
  useEffect(() => {
    if (auth?.user && !page) setPage(auth.user.role === "customer" ? "overview" : auth.user.role === "vendor" ? "portal" : "admin");
  }, [auth, page]);

  if (!authReady) return <main className="login-layout"><div className="loading-state">Checking your secure session…</div></main>;
  if (!auth?.user) return <Login onLogin={login} initialMode={authMode} onNavigate={navigateAuth} initialError={authError} />;
  const { user } = auth;
  const token = undefined;
  const rolePages = user.role === "customer"
    ? ["overview", "marketplace", "shortlist", "budget", "inbox", "account"]
    : user.role === "vendor"
      ? ["portal", "leads", "availability", "account"]
      : ["admin", "approvals", "account"];
  const defaultPage = rolePages[0];
  const activePage = rolePages.includes(page) ? page : defaultPage;
  const titleMap = { overview: "Your planning space", marketplace: "Find your event team", shortlist: "Your shortlist", budget: "Budget planner", inbox: "Your messages", portal: "Your business profile", leads: "Lead inbox", availability: "Availability", admin: "Admin overview", approvals: "Vendor approvals", account: "Account security" };
  const pageTitle = titleMap[activePage] || titleMap.overview;
  function startChat(inquiry) { setChatInquiry(inquiry); }
  let content;
  if (user.role === "customer") {
    if (activePage === "marketplace") content = <Marketplace token={token} onChat={(vendor) => request("/api/inquiries", { token, method: "POST", body: JSON.stringify({ vendor_id: vendor.id }) }).then(startChat).catch((err) => notice(err.message))} onNotice={notice} />;
    else if (activePage === "shortlist") content = <ShortlistPage token={token} onChat={(vendor) => request("/api/inquiries", { token, method: "POST", body: JSON.stringify({ vendor_id: vendor.id }) }).then(startChat).catch((err) => notice(err.message))} onNotice={notice} />;
    else if (activePage === "budget") content = <BudgetPage token={token} onNotice={notice} />;
    else if (activePage === "inbox") content = <InboxPage token={token} user={user} onNotice={notice} onChat={startChat} onNavigate={setPage} />;
    else content = <CustomerHome user={user} token={token} onNavigate={setPage} setChatInquiry={setChatInquiry} />;
  } else if (user.role === "vendor") {
    if (activePage === "leads") content = <InboxPage token={token} user={user} onNotice={notice} onChat={startChat} onNavigate={setPage} vendorMode />;
    else content = <VendorPortal token={token} onNotice={notice} onChat={startChat} />;
  } else {
    content = <AdminPage token={token} onNotice={notice} />;
  }
  if (activePage === "account") content = <AccountSecurity token={token} user={user} onUserUpdate={(nextUser) => setAuth((current) => ({ ...current, user: nextUser }))} onLogout={logout} />;
  return <div className="app-shell"><Sidebar user={user} page={activePage} setPage={setPage} onLogout={logout} /><main className="main-area"><Topbar title={pageTitle} user={user} onAccount={() => setPage("account")} /><div className="scroll-area">{content}</div></main>
    {toastMessage && <div className="toast"><span className="toast-check"><Check size={14} /></span>{toastMessage}<button onClick={() => setToastMessage("")}><X size={15} /></button></div>}
    {chatInquiry && <ChatPanel token={token} user={user} inquiry={chatInquiry} onClose={() => setChatInquiry(null)} />}
  </div>;
}
