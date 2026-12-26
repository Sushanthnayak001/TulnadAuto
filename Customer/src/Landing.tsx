import { useEffect, useState } from "react";
import { ArrowRight, Bike, CarFront, CarTaxiFront, Headphones, Menu, ShieldCheck, X, type LucideIcon } from "lucide-react";
import heroCoast1920 from "./assets/landing/hero-coast-1920.webp";
import heroCoast1280 from "./assets/landing/hero-coast-1280.webp";
import cardYakshagana from "./assets/landing/card-yakshagana.webp";
import cardPanambur from "./assets/landing/card-panambur-sunset.webp";
import cardGuttuMane from "./assets/landing/card-guttu-mane.webp";
import "./landing.css";

type Navigate = (path: string) => void;
type IconType = LucideIcon;

const sectionLinks = [
  { label: "Home", target: "home" },
  { label: "Services", target: "services" },
  { label: "Safety", target: "safety" },
  { label: "About", target: "about" },
  { label: "Support", target: "support" },
] as const;

const cultureCards = [
  { src: cardYakshagana, alt: "Yakshagana performer in full costume and crown" },
  { src: cardPanambur, alt: "Sunset over Panambur Beach" },
  { src: cardGuttuMane, alt: "Traditional Guttu Mane with a tiled roof", credit: "Photo: Vaishnu Pilar, CC BY-SA 4.0" },
];

const services: { id?: string; icon: IconType; title: string; sub: string }[] = [
  { icon: Bike, title: "Bike Rides", sub: "Beat the traffic" },
  { icon: CarTaxiFront, title: "Auto Rides", sub: "Easy everyday rides" },
  { icon: CarFront, title: "Car Rides", sub: "Travel in comfort" },
  { id: "safety", icon: ShieldCheck, title: "Safe & Secure", sub: "Your safety first" },
  { id: "support", icon: Headphones, title: "24/7 Support", sub: "We're here to help" },
];

/* Scrolls inside the landing page without touching the hash router. */
function scrollToSection(id: string) {
  if (id === "home") {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - 90;
  window.scrollTo({ top, behavior: "smooth" });
  el.classList.remove("ld-flash");
  void el.offsetWidth;
  el.classList.add("ld-flash");
}

function TulnadLogo() {
  return (
    <a className="ld-logo" href="#/" aria-label="Tulnad home">
      <svg className="ld-logo-mark" viewBox="0 0 56 30" fill="none" aria-hidden="true">
        <path d="M4 26C9 13 19 6 31 6c10 0 17.5 5 21 12" stroke="#079B79" strokeWidth="6.5" strokeLinecap="round" />
        <path d="M17 26c3.4-6 8.4-9 14.2-9 4.4 0 8.2 1.7 11 4.6" stroke="#32C9A8" strokeWidth="3.4" strokeLinecap="round" />
      </svg>
      <span className="ld-logo-text">
        <span className="ld-logo-name">TULNAD<sup>®</sup></span>
        <span className="ld-logo-tag">Move with Tulnad</span>
      </span>
    </a>
  );
}

function LandingNav({ navigate }: { navigate: Navigate }) {
  const [open, setOpen] = useState(false);
  const go = (target: string) => {
    setOpen(false);
    scrollToSection(target);
  };
  return (
    <header className="ld-nav">
      <TulnadLogo />
      <button className="ld-burger" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <X size={24} /> : <Menu size={24} />}
      </button>
      <nav className={`ld-nav-menu ${open ? "is-open" : ""}`}>
        <ul className="ld-nav-links">
          {sectionLinks.map(({ label, target }) => (
            <li key={label}>
              <button className={target === "home" ? "is-active" : ""} onClick={() => go(target)}>{label}</button>
            </li>
          ))}
        </ul>
        <div className="ld-nav-actions">
          <button className="ld-btn-login" onClick={() => navigate("/login")}>Login</button>
          <button className="ld-btn-register" onClick={() => navigate("/register")}>Register</button>
        </div>
      </nav>
    </header>
  );
}

function HeroCultureCards() {
  return (
    <div className="ld-culture">
      {cultureCards.map(({ src, alt, credit }) => (
        <figure className="ld-culture-card" key={src} title={credit}>
          <img src={src} alt={alt} width={480} height={480} loading="eager" decoding="async" />
        </figure>
      ))}
    </div>
  );
}

function ServiceCard({ id, icon: Icon, title, sub }: (typeof services)[number]) {
  return (
    <article className="ld-service" id={id}>
      <span className="ld-service-icon"><Icon size={25} strokeWidth={2} /></span>
      <span className="ld-service-copy">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
    </article>
  );
}

function CoastWave() {
  return (
    <svg className="ld-wave" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 62C160 40 300 30 470 46s300 40 520 30 330-38 450-34V120H0Z" fill="#F1E7D7" opacity=".9" />
      <path d="M0 80c190-22 360-26 560-8s380 26 560 10 250-24 320-20V120H0Z" fill="#FFFDF7" />
    </svg>
  );
}

function Palm({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 120 110" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeLinecap="round">
        <path d="M38 108c4-26 1-50-9-72" strokeWidth="4" />
        <path d="M29 36C17 28 6 31 1 40M29 36c-4-13 2-24 13-27M29 36c10-10 23-10 30-1M29 36c13-1 21 6 23 16M29 36c-8 5-12 14-11 24" strokeWidth="3" />
        <path d="M82 108c1-18-2-33-8-46" strokeWidth="3" />
        <path d="M74 62c-9-5-17-3-21 3M74 62c-2-9 2-16 10-18M74 62c7-6 16-5 21 1M74 62c9 0 14 5 15 12" strokeWidth="2.4" />
      </g>
    </svg>
  );
}

export function Landing({ navigate }: { navigate: Navigate }) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div className="ld">
      <LandingNav navigate={navigate} />

      <section className="ld-hero" id="home">
        <div className="ld-hero-media">
          <img
            src={heroCoast1920}
            srcSet={`${heroCoast1280} 1280w, ${heroCoast1920} 1920w`}
            sizes="(max-width: 900px) 100vw, 82vw"
            alt="Aerial view of a lighthouse on a rocky headland beside the Arabian Sea and coconut groves"
            {...{ fetchpriority: "high" }}
            decoding="async"
          />
        </div>
        <div className="ld-hero-shade" aria-hidden="true" />

        <div className="ld-hero-copy">
          <p className="ld-kannada" lang="kn">
            ನಮ್ಮ ಕರಾವಳಿ, ನಮ್ಮ ಪ್ರಯಾಣ
            <svg className="ld-squiggle" viewBox="0 0 80 12" fill="none" aria-hidden="true">
              <path d="M2 8c10-6 18-6 26-2s16 4 24 0 16-5 26-1" stroke="#32C9A8" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </p>
          <p className="ld-eyebrow">OUR COAST, OUR JOURNEY</p>
          <h1 className="ld-title">
            Your Journey.<br />
            Your Comfort.<br />
            <span>Your Tulnad.</span>
          </h1>
          <p className="ld-lead">
            Tulnad's own ride-booking platform.<br />
            Safe. Reliable. Local.
          </p>
          <button className="ld-cta" onClick={() => navigate("/book")}>
            Book Your Ride <ArrowRight size={22} strokeWidth={2.2} />
          </button>
        </div>

        <HeroCultureCards />
        <CoastWave />
      </section>

      <div className="ld-ground">
        <Palm className="ld-palm ld-palm-left" />
        <Palm className="ld-palm ld-palm-right" />
        <section className="ld-services" id="services" aria-label="Tulnad services">
          {services.map((service) => <ServiceCard key={service.title} {...service} />)}
        </section>
      </div>

      <footer className="ld-foot" id="about">
        <span>Rooted in Tulunad. Ready for every journey.</span>
        <button onClick={() => navigate("/register")}>Join Tulnad <ArrowRight size={16} /></button>
      </footer>
    </div>
  );
}
