import { useCallback, useEffect, useRef, useState } from "react";
import { createAccount, signIn } from "./auth.js";
import { apiRequest } from "./api.js";
import { getRarity, RARITIES } from "./rarity.js";
import RarityStars from "./RarityStars.jsx";
import { BrandMark, SparkleMark } from "./IconMarks.jsx";
import { getBox, rollBoxRarity } from "./boxes.js";
import { PACK_TYPES, PACK_TYPE_IDS } from "./pack-types.js";
import classicBoosterImage from "./assets/booster-classic.png";
import prismBoosterImage from "./assets/booster-prism.png";
import blackMarketBoosterImage from "./assets/booster-black-market.png";
import { AVATARS, getAvatar } from "./avatars.js";
import { resizeProfileImage } from "./profile-image.js";
import { discoverArticles, getArticleSummary } from "./wikipedia.js";
import { enrichCard, getWearCondition, getWearCrowns } from "./card-stats.js";
import { getRouletteDurationMs, makeRoulette } from "./roulette.js";
import { playBoxOpenSound, playCardRevealSound, playRiskLoseSound, playRiskWinSound, startLoadingSound, startRiskWheelSpinSound, startRouletteSound } from "./sounds.js";
import { createPlayerDrop, mergeLiveDrops } from "./drop-feed.js";
import RealtimeSocialPage from "./SocialPage.jsx";
import { DEFAULT_THEME_ID, THEMES } from "./themes.js";
import { sortCollectionCards } from "./collection-sort.js";
import { getAuctionTerms } from "./auction-policy.js";
import { sortAuctions } from "./auction-sort.js";
import { levelProgress } from "./progression.js";
import { RISK_DUEL_DAMAGE_OPTIONS, RISK_DUEL_MODES, RISK_DUEL_SUCCESS_RATES } from "./risk-duel.js";
import { BATTLE_PASS, COIN_PACKS, formatShopPrice, totalCoinsForPack } from "./shop-config.js";
import { COUNTRY_OPTIONS, countryFlag, countryName } from "./countries.js";

// Visual-only constants for the casino-style risk-duel wheel: the spin always lands on the
// server-authoritative roll (1-100), these only control how the spin looks and feels.
const RISK_WHEEL_SPIN_MS = 3400;
const RISK_WHEEL_BASE_TURNS = 7;
const RISK_WHEEL_POCKETS = 50;
const RISK_WHEEL_LIGHT_COUNT = 24;

const RARITY_STARS = Object.fromEntries(RARITIES.map((rarity, index) => [rarity.id, index + 1]));
const BOOSTER_IMAGES = {
  classic: classicBoosterImage,
  rare: prismBoosterImage,
  legendary: blackMarketBoosterImage,
};
const COLLECTION_SORT_OPTIONS = [
  ["recent", "Ordre récent"],
  ["name-asc", "Nom · A à Z"],
  ["name-desc", "Nom · Z à A"],
  ["rarity-desc", "Rareté · décroissante"],
  ["rarity-asc", "Rareté · croissante"],
  ["worn", "Usage · plus usées"],
  ["clean", "Usage · moins usées"],
  ["power", "Force · plus élevée"],
];

function CollectionSortControl({ value, onChange, label = "Trier la collection" }) {
  return <label className="collection-sort-control">{label}<select aria-label={label} onChange={(event) => onChange(event.target.value)} value={value}>
    {COLLECTION_SORT_OPTIONS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}

async function chooseCountry(countryCode) {
  setSavingCountry(true);
  try {
    await onSaveCountry(countryCode);
  } finally {
    setSavingCountry(false);
  }
}

const NAV_ICON_PATHS = {
  packs: <><rect height="12" rx="1.2" width="16" x="4" y="8" /><path d="M4 8h16M12 8v12M12 8c-1.2-3-5-3-5-.5S9.5 8 12 8Zm0 0c1.2-3 5-3 5-.5S14.5 8 12 8Z" /></>,
  collection: <><path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5v-13Z" /><path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5v-13Z" /></>,
  market: <path d="M12 3v4M12 21v-4M5 7h14M7 7l-3 6h6L7 7Zm10 0-3 6h6l-3-6Z" />,
  guild: <path d="M12 3 19 6v6c0 4.4-3 7.6-7 8.5C8 19.6 5 16.4 5 12V6l7-3Z" />,
  trades: <path d="M4 7h13l-3-3m3 3-3 3M20 17H7l3 3m-3-3 3-3" />,
  battle: <path d="M5 5 12 12M19 5 12 12M6 18l4-4M18 18l-4-4" />,
  dice: <><rect height="16" rx="3" width="16" x="4" y="4" /><circle cx="8.5" cy="8.5" r="1.3" /><circle cx="15.5" cy="8.5" r="1.3" /><circle cx="8.5" cy="15.5" r="1.3" /><circle cx="15.5" cy="15.5" r="1.3" /><circle cx="12" cy="12" r="1.3" /></>,
  profile: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.5-3.5 3-5.5 7-5.5s6.5 2 7 5.5" /></>,
  friends: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19c.4-3 2.2-4.6 5.5-4.6s5.1 1.6 5.5 4.6M16 5.5a3 3 0 0 1 0 5.8m1.2 3.2c2.1.6 3.2 2.1 3.4 4.5" /></>,
  bell: <><path d="M12 3a5 5 0 0 0-5 5v3.5c0 1-.4 2-1.1 2.7L5 15h14l-.9-.8A3.8 3.8 0 0 1 17 11.5V8a5 5 0 0 0-5-5Z" /><path d="M9.5 18a2.5 2.5 0 0 0 5 0" /></>,
  gear: <><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /><path d="M19.4 13a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V19a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 17.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 13a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 6.6a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V1a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H23a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></>,
  shield: <><path d="M12 3 19 6v5.8c0 4.1-2.7 7.4-7 9.2-4.3-1.8-7-5.1-7-9.2V6l7-3Z" /><path d="m9 12 2 2 4-4" /></>,
  dots: <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
};

function NavIcon({ name, filled = false }) {
  return (
    <svg aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24">
      {NAV_ICON_PATHS[name]}
    </svg>
  );
}

const SPIN_SPEED_PREFERENCE_KEY = "wiki-wonders.double-speed.v1";
const ROULETTE_HISTORY_KEY = "wiki-wonders.roulette-history.v1";
const SEEN_POPUP_IDS_KEY = "wiki-wonders.seen-popups.v1";
const SEEN_POPUP_IDS_LIMIT = 500;
const ACTIONABLE_NOTIFICATION_KINDS = new Set(["friend_request", "trade_offer", "battle_invite", "risk_duel_invite", "risk_duo_invite"]);

function loadSeenPopupIds(email) {
  try {
    const raw = window.localStorage.getItem(`${SEEN_POPUP_IDS_KEY}:${email.toLowerCase()}`);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

function saveSeenPopupIds(email, ids) {
  try {
    const trimmed = [...ids].slice(-SEEN_POPUP_IDS_LIMIT);
    window.localStorage.setItem(`${SEEN_POPUP_IDS_KEY}:${email.toLowerCase()}`, JSON.stringify(trimmed));
  } catch {
    // Local storage unavailable (private browsing, quota, etc.) - popups may reappear, but the app keeps working.
  }
}
const WEAR_LABELS = {
  "factory-new": "Neuve",
  "minimal-wear": "Très peu usée",
  "field-tested": "Testée",
  "well-worn": "Usée",
  "battle-scarred": "Très usée",
};

function LiveDropFeed({ drops }) {
  const items = drops.map((drop) => (
    <li className={`live-ticker-item rarity-${getRarity(drop.rarity).id}${drop.isCurrentPlayer ? " live-drop-player" : ""}`} key={drop.id}>
      <span className="live-ticker-art" aria-hidden="true">
        <LiveDropArtwork drop={drop} key={`${drop.id}-${drop.imageUrl}`} />
      </span>
      <strong>{drop.isCurrentPlayer ? "Vous" : drop.player}</strong>
      <span className="live-ticker-title">{drop.title}</span>
      <small>{getRarity(drop.rarity).label}</small>
    </li>
  ));
  return (
    <aside className="live-ticker" aria-label="Fil d’activité : tirages réels et simulations signalées">
      <span className="live-ticker-tag"><i aria-hidden="true" />LIVE</span>
      {drops.length ? (
        <div className="live-ticker-viewport" aria-live="polite" aria-relevant="additions" style={{ "--ticker-duration": "72s" }}>
          <ol className="live-ticker-track">
            <li className="live-ticker-copy"><ol>{items}</ol></li>
            <li aria-hidden="true" className="live-ticker-copy"><ol>{items.map((item) => ({ ...item, key: `copy-${item.key}` }))}</ol></li>
          </ol>
        </div>
      ) : <span className="live-ticker-empty" role="status">Aucun tirage récent</span>}
    </aside>
  );
}

function LiveDropArtwork({ drop }) {
  const [failed, setFailed] = useState(false);
  return drop.imageUrl && !failed
    ? <img alt="" loading="lazy" onError={() => setFailed(true)} src={drop.imageUrl} />
    : <span className="live-ticker-placeholder" aria-hidden="true" />;
}

function RarityLegend() {
  return (
    <ul className="rarity-legend" aria-label="Niveaux de rareté">
      {RARITIES.map((rarity) => (
        <li className={`rarity-${rarity.id}`} key={rarity.id}>
          <RarityStars rarityId={rarity.id} />
          <span>{rarity.label}</span>
        </li>
      ))}
    </ul>
  );
}

function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function BoosterTypeCard({ loading, opening, packType, state, now, onOpen }) {
  const meta = PACK_TYPES[packType];
  const box = getBox(meta.boxId);
  const maxCharges = state?.maxCharges ?? meta.maxCharges;
  const charges = state?.charges ?? 0;
  const nextChargeAt = state?.nextChargeAt ?? null;
  const rechargeMs = state?.rechargeMs ?? meta.rechargeMs;
  const remainingMs = nextChargeAt ? Math.max(0, nextChargeAt - now) : 0;
  const atCap = charges >= maxCharges;
  const canOpen = charges > 0 && !loading;
  const fillPercent = Math.min(100, Math.round((charges / maxCharges) * 100));
  const progressPercent = nextChargeAt ? Math.min(100, Math.round(((rechargeMs - remainingMs) / rechargeMs) * 100)) : 0;
  const isThisOpening = opening === packType;

  return (
    <article className={`booster-choice booster-type-card box-theme-${box.theme}${packType === "legendary" ? " booster-market-black" : ""}`}>
      <button
        aria-label={canOpen ? `Ouvrir un ${meta.label.toLowerCase()}` : `${meta.label} indisponible pour le moment`}
        className="booster-choice-button"
        disabled={!canOpen || loading}
        onClick={() => onOpen(packType)}
        type="button"
      >
        <span className={`booster-pack-art booster-pack-art-${packType}`} aria-hidden="true">
          <img className="booster-pack-image" src={BOOSTER_IMAGES[packType]} alt="" />
        </span>
        <span className="booster-choice-copy">
          <strong>{meta.label}</strong>
          <span>{meta.tagline}</span>
          <b className="booster-open-cta">{isThisOpening ? "Préparation…" : canOpen ? "Ouvrir le paquet" : "Indisponible"} <i aria-hidden="true">↗</i></b>
        </span>
      </button>
      {charges > 1 && <span className="booster-stack-badge" aria-hidden="true">×{charges}</span>}
      <div className="booster-charge-panel" role="status" aria-live="polite">
        <div className="booster-charge-count">
          <strong>{charges}</strong><span>/ {maxCharges} prêts</span>
        </div>
        <div className="booster-charge-bar" aria-hidden="true"><div className="booster-charge-bar-fill" style={{ width: `${fillPercent}%` }} /></div>
        {atCap ? (
          <p className="booster-charge-note booster-charge-full">Réserve au maximum.</p>
        ) : (
          <>
            <p className="booster-charge-timer">Prochain dans <span className="booster-timer-value">{formatCountdown(remainingMs)}</span></p>
            <div className="booster-recharge-bar" aria-hidden="true"><div className="booster-recharge-bar-fill" style={{ width: `${progressPercent}%` }} /></div>
          </>
        )}
      </div>
    </article>
  );
}

function HowPacksWorkModal({ onClose }) {
  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return (
    <div className="howto-overlay" role="dialog" aria-modal="true" aria-labelledby="howto-title">
      <button className="detail-backdrop" onClick={onClose} type="button" aria-label="Fermer" />
      <section className="howto-dialog">
        <button className="pack-close detail-close" onClick={onClose} type="button" aria-label="Fermer">×</button>
        <h2 id="howto-title">Comment marchent les paquets ?</h2>
        <p>Trois types de paquets se rechargent en parallèle, chacun avec sa propre réserve et sa propre vitesse.</p>
        <ul className="howto-list">
          {PACK_TYPE_IDS.map((id) => {
            const meta = PACK_TYPES[id];
            const recharge = meta.rechargeMs >= 24 * 60 * 60 * 1000
              ? "24 h"
              : meta.rechargeMs >= 60 * 60 * 1000
                ? `${meta.rechargeMs / (60 * 60 * 1000)} h`
                : `${meta.rechargeMs / 60000} min`;
            return (
              <li className={`howto-item howto-${id}`} key={id}>
                <strong>{meta.label}</strong>
                <span>{meta.maxCharges} en réserve · +1 toutes les {recharge}</span>
              </li>
            );
          })}
        </ul>
        <p className="howto-note">But : agrandir votre collection et exposer 4 cartes en vitrine. Enchérissez au marché, rejoignez une guilde et échangez avec vos amis. Chaque paquet révèle 5 cartes ; les réserves se rechargent hors ligne.</p>
      </section>
    </div>
  );
}

function BoosterHome({ loading, opening, booster, now, onOpen, cards, progression, displayName }) {
  const [howtoOpen, setHowtoOpen] = useState(false);
  const ownedCount = cards ? cards.filter((card) => card.ownershipState === "owned" && card.assetId).length : 0;
  const readyCount = booster ? PACK_TYPE_IDS.reduce((sum, id) => sum + (booster[id]?.charges || 0), 0) : 0;
  const firstName = (displayName || "").trim().split(/\s+/)[0] || "";
  return (
    <section className="box-selection booster-home" aria-labelledby="box-selection-title">
      <div className="home-hero" aria-hidden="true">
        <span className="home-hero-glow home-hero-glow-a" />
        <span className="home-hero-glow home-hero-glow-b" />
      </div>
      <div className="box-selection-heading home-hero-content">
        <p className="eyebrow home-hero-eyebrow">{firstName ? `Bon retour, ${firstName}` : "Votre collection vous attend"}</p>
        <h2 id="box-selection-title" className="home-hero-title">Ouvrir un <span className="home-hero-accent">paquet</span></h2>
        <p className="home-hero-subtitle">Découvrez 5 nouvelles cartes Wikipédia à chaque paquet. Trois réserves distinctes se rechargent automatiquement.</p>
        <div className="home-hero-stats" role="group" aria-label="Votre progression">
          <div className="home-stat-chip">
            <strong>{ownedCount}</strong>
            <span>carte{ownedCount > 1 ? "s" : ""} collectée{ownedCount > 1 ? "s" : ""}</span>
          </div>
          <div className="home-stat-chip">
            <strong>{progression?.level ?? 1}</strong>
            <span>niveau</span>
          </div>
          <div className="home-stat-chip">
            <strong>{readyCount}</strong>
            <span>paquet{readyCount > 1 ? "s" : ""} prêt{readyCount > 1 ? "s" : ""}</span>
          </div>
        </div>
      </div>
      <div className="booster-triple-layout">
        {PACK_TYPE_IDS.map((packType) => (
          <BoosterTypeCard
            key={packType}
            loading={loading}
            opening={opening}
            packType={packType}
            state={booster?.[packType]}
            now={now}
            onOpen={onOpen}
          />
        ))}
      </div>
      <button className="text-button howto-trigger" onClick={() => setHowtoOpen(true)} type="button">Comment ça marche ?</button>
      <RarityLegend />
      {howtoOpen && <HowPacksWorkModal onClose={() => setHowtoOpen(false)} />}
    </section>
  );
}

function ShopSection({ stripeConfigured, battlePassActive, busyId, onBuyCoins, onBuyBattlePass }) {
  return (
    <section className="shop-section" id="premium-shop" aria-labelledby="shop-section-title">
      <div className="box-selection-heading">
        <h2 id="shop-section-title">Boutique</h2>
        <p>Des pièces supplémentaires et le Pass de combat, pour accélérer votre collection. Paiement réel sécurisé par Stripe.</p>
      </div>
      {!stripeConfigured && (
        <p className="shop-config-notice" role="status">
          La boutique est affichée mais les achats réels sont désactivés : ce serveur local n’a pas encore de clé Stripe configurée.
          Ajoutez <code>STRIPE_SECRET_KEY</code> dans un fichier <code>.env</code> à la racine du projet puis relancez le serveur (voir le README).
        </p>
      )}
      <div className="shop-coin-grid">
        {COIN_PACKS.map((pack) => {
          const isBusy = busyId === pack.id;
          return (
            <article className={`shop-coin-card${pack.badge ? " shop-coin-card-featured" : ""}`} key={pack.id}>
              {pack.badge && <span className="shop-badge">{pack.badge}</span>}
              <span className="shop-coin-icon" aria-hidden="true">◉</span>
              <strong className="shop-coin-amount">{totalCoinsForPack(pack).toLocaleString("fr-FR")}</strong>
              <span className="shop-coin-label">pièces{pack.bonusCoins ? ` (dont +${pack.bonusCoins.toLocaleString("fr-FR")} bonus)` : ""}</span>
              <h3>{pack.label}</h3>
              <p>{pack.tagline}</p>
              <button
                className="primary-button shop-buy-button"
                disabled={Boolean(busyId) || !stripeConfigured}
                onClick={() => onBuyCoins(pack.id)}
                type="button"
              >
                {isBusy ? "Redirection vers Stripe…" : `Acheter · ${formatShopPrice(pack.priceCents)}`}
              </button>
            </article>
          );
        })}
      </div>
      <article className={`shop-battlepass-card${battlePassActive ? " shop-battlepass-active" : ""}`}>
        <div className="shop-battlepass-glow" aria-hidden="true" />
        <div className="shop-battlepass-body">
          <span className="shop-badge shop-badge-pass">PASS DE COMBAT</span>
          <h3>{BATTLE_PASS.label}</h3>
          <p>{BATTLE_PASS.tagline}</p>
          <ul className="shop-battlepass-perks">
            {BATTLE_PASS.perks.map((perk) => <li key={perk}><span aria-hidden="true">✓</span>{perk}</li>)}
          </ul>
          {battlePassActive ? (
            <span className="shop-battlepass-owned">Déjà actif sur ce compte ✓</span>
          ) : (
            <button
              className="primary-button shop-buy-button shop-battlepass-button"
              disabled={Boolean(busyId) || !stripeConfigured}
              onClick={onBuyBattlePass}
              type="button"
            >
              {busyId === BATTLE_PASS.id ? "Redirection vers Stripe…" : `Débloquer · ${formatShopPrice(BATTLE_PASS.priceCents)} (à vie)`}
            </button>
          )}
        </div>
      </article>
    </section>
  );
}

function AuthScreen({ onAuthenticated, initialMode = "create" }) {
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [avatarImage, setAvatarImage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const user = mode === "create"
        ? await createAccount(email, password, username, avatarImage)
        : await signIn(email, password);
      onAuthenticated(user.email);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Une erreur est survenue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function chooseSignupPhoto(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      setAvatarImage(await resizeProfileImage(file));
      setError("");
    } catch (photoError) {
      setError(photoError.message);
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-card">
          <a className="wordmark auth-wordmark" href="#" aria-label="Wiki Wonders accueil">
            <span className="wordmark-icon" aria-hidden="true"><BrandMark /></span><span>Wiki Wonders</span>
          </a>
          <p className="eyebrow auth-kicker">{mode === "create" ? "Le savoir devient collection" : "Ravi de vous revoir"}</p>
          <h1 id="auth-title">{mode === "create" ? "Le collectionneur de cartes Wikipédia." : "Bon retour parmi nous."}</h1>
          <p className="auth-intro">{mode === "create" ? "Créez votre compte de collectionneur." : "Connectez-vous pour retrouver votre collection."}</p>
          <form onSubmit={handleSubmit}>
            {mode === "create" && <>
              <label htmlFor="username">Pseudo de joueur</label>
              <input autoComplete="nickname" id="username" maxLength={18} minLength={3} onChange={(event) => setUsername(event.target.value)} pattern="[A-Za-z0-9_]{3,18}" placeholder="Ex. AtlasCurieux" required type="text" value={username} />
              <div className="signup-photo-control">
                <input accept="image/jpeg,image/png,image/webp" className="signup-photo-input" id="signup-photo" onChange={chooseSignupPhoto} type="file" />
                <label className="signup-photo-picker" htmlFor="signup-photo">
                  <span className={`signup-avatar${avatarImage ? " signup-avatar-image" : ""}`}>
                    {avatarImage ? <img alt="" src={avatarImage} /> : <BrandMark />}
                    <i aria-hidden="true">+</i>
                  </span>
                  <span className="signup-photo-copy"><strong>{avatarImage ? "Photo ajoutée" : "Ajouter une photo"}</strong><small>Facultatif · JPG, PNG ou WebP</small></span>
                  <span className="signup-photo-action">{avatarImage ? "Modifier" : "Choisir"}</span>
                </label>
              </div>
            </>}
            <label htmlFor="email">Adresse e-mail</label>
            <input autoComplete="email" id="email" onChange={(event) => setEmail(event.target.value)} placeholder="vous@exemple.fr" required type="email" value={email} />
            <label htmlFor="password">Mot de passe</label>
            <input autoComplete={mode === "create" ? "new-password" : "current-password"} id="password" minLength={mode === "create" ? 8 : undefined} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "create" ? "8 caractères minimum" : "Votre mot de passe"} required type="password" value={password} />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button auth-submit" disabled={busy} type="submit">
              {busy ? "Un instant…" : mode === "create" ? "Créer mon compte" : "Me connecter"}
              {!busy && <span aria-hidden="true">↗</span>}
            </button>
          </form>
          <p className="auth-switch">
            {mode === "create" ? "Déjà un compte ?" : "Nouveau ici ?"}{" "}
            <button onClick={() => { setMode(mode === "create" ? "signin" : "create"); setError(""); }} type="button">
              {mode === "create" ? "Se connecter" : "Créer un compte"}
            </button>
          </p>
          {mode === "create" && <p className="privacy-note">Votre photo est facultative. Les images de cartes restent créditées à leurs auteurs.</p>}
        </div>
      </section>
    </main>
  );
}

function MarketPage({ cards, coins, initialAssetId, onAccountRefresh, onError, onNotice }) {
  const [auctions, setAuctions] = useState([]);
  const [assetId, setAssetId] = useState(initialAssetId || "");
  const [startPrice, setStartPrice] = useState(2);
  const [durationHours, setDurationHours] = useState(24);
  const [auctionSort, setAuctionSort] = useState("ending");
  const [busyId, setBusyId] = useState("");
  const [draftAmounts, setDraftAmounts] = useState({});
  const [activeAuctionId, setActiveAuctionId] = useState("");
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const activeAuction = auctions.find((auction) => auction.id === activeAuctionId) || null;
  const sellableCards = cards.filter((card) => card.ownershipState === "owned" && card.assetId);
  const selectedCard = sellableCards.find((card) => card.assetId === assetId);
  const activeAuctionCount = auctions.filter((auction) => auction.isMine).length;
  const orderedAuctions = sortAuctions(auctions, auctionSort);

  useEffect(() => {
    if (!selectedCard) return;
    const terms = getAuctionTerms(selectedCard.rarity);
    setStartPrice(terms.startPrice);
    setDurationHours(terms.durationHours);
  }, [selectedCard?.assetId, selectedCard?.rarity]);

  const refresh = useCallback(async () => {
    const result = await apiRequest("/market/auctions");
    setAuctions(result.auctions);
    return result.auctions;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const result = await apiRequest("/market/auctions");
        if (!cancelled) setAuctions(result.auctions);
      } catch (loadError) {
        if (!cancelled) onError(loadError.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        Promise.all([refresh(), onAccountRefresh()]).catch((loadError) => onError(loadError.message));
      }
    }, 2500);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [onAccountRefresh, onError, refresh]);

  async function createListing(event) {
    event.preventDefault();
    if (!assetId) return;
    setBusyId("create");
    try {
      await apiRequest("/market/auctions", { method: "POST", body: { assetId, startPrice: Number(startPrice), durationHours: Number(durationHours) } });
      setAssetId("");
      await Promise.all([refresh(), onAccountRefresh()]);
      setCreateOpen(false);
      onNotice("Votre carte est maintenant proposée sur le marché.");
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function bid(auction, amount) {
    setBusyId(auction.id);
    try {
      await apiRequest(`/market/auctions/${auction.id}/bid`, { method: "POST", body: { amount } });
      setActiveAuctionId("");
      await Promise.all([refresh(), onAccountRefresh()]);
      onNotice("Votre enchère a bien été enregistrée.");
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="economy-page">
      <div className="economy-heading">
        <div><p className="eyebrow">ÉCHANGES ENTRE COLLECTIONNEURS</p><h1>Le marché</h1><p>Les mises sont bloquées à l’enchère. Si vous êtes dépassé, vos pièces vous sont rendues automatiquement.</p></div>
        <div className="wallet-balance"><span>◉</span><strong>{coins}</strong><small>PIÈCES</small></div>
      </div>
      <button className="market-create-trigger" disabled={!sellableCards.length || activeAuctionCount >= 5} onClick={() => setCreateOpen(true)} type="button">
        <span className="market-create-trigger-icon" aria-hidden="true">＋</span><span><strong>Mettre une carte aux enchères</strong><small>{activeAuctionCount >= 5 ? "Limite de 5 annonces actives atteinte" : sellableCards.length ? `${sellableCards.length} carte${sellableCards.length > 1 ? "s" : ""} disponible${sellableCards.length > 1 ? "s" : ""} · ${activeAuctionCount}/5 annonces actives` : "Ajoutez des cartes à votre collection pour commencer"}</small></span><b aria-hidden="true">↗</b>
      </button>
      {createOpen && <div className="market-create-backdrop" onClick={() => setCreateOpen(false)} role="presentation">
        <form className="market-create-dialog" onClick={(event) => event.stopPropagation()} onSubmit={createListing} aria-labelledby="market-create-title" aria-modal="true" role="dialog">
          <button aria-label="Fermer la mise en vente" className="market-bid-close" onClick={() => setCreateOpen(false)} type="button">×</button>
          <p className="eyebrow">NOUVELLE ANNONCE</p><h2 id="market-create-title">Choisissez votre carte</h2><p className="market-create-dialog-intro">Votre annonce reste en ligne jusqu’à la fin du compte à rebours et ne peut pas être retirée. Les suggestions de prix et de durée dépendent de la rareté.</p>
          <div className="market-create-card-picker" role="group" aria-label="Cartes disponibles à la vente">
            {sellableCards.map((card) => <button aria-pressed={assetId === card.assetId} className={`market-create-card rarity-${getRarity(card.rarity).id}${assetId === card.assetId ? " market-create-card-selected" : ""}`} key={card.assetId} onClick={() => setAssetId(card.assetId)} type="button">
              <span className="market-create-card-art"><MarketCardArtwork card={card} /></span><strong>{card.title}</strong><small>{getRarity(card.rarity).label}</small>
            </button>)}
          </div>
          <div className="market-create-settings">
            <label>Prix de départ{selectedCard && <small className="market-term-hint">Suggestion pour {getRarity(selectedCard.rarity).label} : {getAuctionTerms(selectedCard.rarity).startPrice} pièces minimum</small>}
              <span className="market-price-input"><button aria-label="Baisser le prix" onClick={() => setStartPrice((value) => Math.max(selectedCard ? getAuctionTerms(selectedCard.rarity).startPrice : 1, Number(value) - 1))} type="button">−</button><input max="1000000" min={selectedCard ? getAuctionTerms(selectedCard.rarity).startPrice : 1} onChange={(event) => setStartPrice(event.target.value)} type="number" value={startPrice} /><button aria-label="Augmenter le prix" onClick={() => setStartPrice((value) => Math.min(1000000, Number(value) + 1))} type="button">+</button><i>◉</i></span>
            </label>
            <label>Durée de l’enchère{selectedCard && <small className="market-term-hint">Suggestion : {getAuctionTerms(selectedCard.rarity).durationHours} h · ajustable</small>}
              <span className="market-duration-control"><select aria-label="Durée de l’enchère en heures" onChange={(event) => setDurationHours(Number(event.target.value))} value={durationHours}>{Array.from({ length: 24 }, (_, index) => index + 1).map((hours) => <option key={hours} value={hours}>{hours} heure{hours > 1 ? "s" : ""}</option>)}</select><strong>{durationHours} h</strong></span>
            </label>
          </div>
          <button className="primary-button market-submit" disabled={!assetId || busyId === "create"} type="submit">{busyId === "create" ? "Publication…" : "Publier l’enchère"} <span>↗</span></button>
        </form>
      </div>}
      <div className="market-listing-heading"><div><p className="eyebrow">ANNONCES PUBLIÉES PAR LES COLLECTIONNEURS</p><h2>Enchères en cours <span>{auctions.length}</span></h2></div><div className="market-listing-controls"><label>Trier par<select aria-label="Trier les enchères" onChange={(event) => setAuctionSort(event.target.value)} value={auctionSort}><option value="ending">Fin imminente</option><option value="newest">Plus récentes</option><option value="oldest">Plus anciennes</option></select></label><button className="text-button" onClick={() => refresh().catch((refreshError) => onError(refreshError.message))} type="button">Actualiser ↻</button></div></div>
      {loading ? <p className="empty-filter">Chargement des enchères…</p> : auctions.length ? (
        <div className="market-grid">{orderedAuctions.map((auction) => {
          const minimum = auction.currentBid ? auction.currentBid + 1 : auction.startPrice;
          return (
            <article className={`market-card rarity-${getRarity(auction.card.rarity).id}`} key={auction.id}>
              <button className="market-card-art" onClick={() => setActiveAuctionId(auction.id)} type="button" aria-label={`Voir les enchères et les offres sur ${auction.card.title}`}>
                <MarketCardArtwork card={auction.card} />
                <span>{getRarity(auction.card.rarity).label} · {auction.bidHistory?.length || 0} mises</span>
              </button>
              <div className="market-card-info">
                <small>VENDEUR · {auction.seller}</small>
                <h3>{auction.card.title}</h3>
                {auction.card.extract && <p className="market-card-description">{auction.card.extract}</p>}
                <CardStats card={auction.card} compact />
                <p className="market-start-price">Départ <b>{auction.startPrice} ◉</b></p>
                <p className="market-current-price">Enchère actuelle <strong>{auction.currentBid ? `${auction.currentBid} ◉` : `${auction.startPrice} ◉`}</strong></p>
                <div className="auction-countdown-panel"><span>FIN DANS</span><AuctionCountdown endsAt={auction.endsAt} /></div>
              </div>
              {auction.isMine
                ? <p className="market-action market-locked-note" role="note">Annonce verrouillée jusqu’à la fin</p>
                : <button className="primary-button market-action market-open-bid" onClick={() => setActiveAuctionId(auction.id)} type="button">{auction.isLeading ? "Votre enchère · modifier" : "Voir et enchérir"} <span>↗</span></button>}
            </article>
          );
        })}</div>
      ) : <div className="empty-state"><span>◉</span><h3>Le marché est calme pour l’instant.</h3><p>Proposez une carte ou revenez voir les prochaines enchères.</p></div>}
      {activeAuction && (() => {
        const minimum = activeAuction.currentBid ? activeAuction.currentBid + 1 : activeAuction.startPrice;
        const amount = Number(draftAmounts[activeAuction.id] ?? minimum);
        return <div className="market-bid-backdrop" onClick={() => setActiveAuctionId("")} role="presentation">
          <section className={`market-bid-dialog rarity-${getRarity(activeAuction.card.rarity).id}`} onClick={(event) => event.stopPropagation()} aria-labelledby="market-bid-title" aria-modal="true" role="dialog">
            <button className="market-bid-close" aria-label="Fermer l’enchère" onClick={() => setActiveAuctionId("")} type="button">×</button>
            <div className="market-bid-card-preview">
              <MarketCardArtwork card={activeAuction.card} />
              <div><small>{getRarity(activeAuction.card.rarity).label} · VENDEUR {activeAuction.seller}</small><h2 id="market-bid-title">{activeAuction.card.title}</h2></div>
            </div>
            <div className="market-bid-current-focus">
              <span>ENCHÈRE ACTUELLE</span>
              <strong>{activeAuction.currentBid ? `${activeAuction.currentBid} ◉` : `${activeAuction.startPrice} ◉`}</strong>
              <small>Prix de départ {activeAuction.startPrice} ◉</small>
            </div>
            <div className="market-bid-summary"><span>Votre portefeuille <strong>{coins} ◉</strong></span><span>Fin dans <strong><AuctionCountdown endsAt={activeAuction.endsAt} /></strong></span></div>
            {!activeAuction.isMine && <p className="market-leading-note">{activeAuction.isLeading ? "Tu as actuellement la meilleure mise. Une nouvelle enchère remplace la tienne ; si un autre joueur te dépasse, ta mise te sera remboursée." : "Ta mise est réservée pendant que tu es en tête. Si un autre joueur te dépasse, elle lui est remboursée automatiquement."}</p>}
            {!activeAuction.isMine && <label className="market-bid-field">Votre mise · minimum {minimum} pièce{minimum > 1 ? "s" : ""}
              <span className="market-price-input"><button aria-label="Diminuer la mise" onClick={() => setDraftAmounts((current) => ({ ...current, [activeAuction.id]: Math.max(minimum, amount - 1) }))} type="button">−</button><input aria-label="Montant de votre enchère" min={minimum} max="1000000" onChange={(event) => setDraftAmounts((current) => ({ ...current, [activeAuction.id]: event.target.value }))} type="number" value={amount} /><button aria-label="Augmenter la mise" onClick={() => setDraftAmounts((current) => ({ ...current, [activeAuction.id]: Math.min(1000000, amount + 1) }))} type="button">+</button><i>◉</i></span>
            </label>}
            {!activeAuction.isMine && <button className="primary-button market-bid-confirm" disabled={Boolean(busyId) || amount < minimum || amount - (activeAuction.isLeading ? activeAuction.currentBid : 0) > coins} onClick={() => bid(activeAuction, amount)} type="button">{busyId === activeAuction.id ? "Mise en cours…" : activeAuction.isLeading ? "Confirmer ma surenchère" : "Confirmer mon enchère"} <span>↗</span></button>}
            {!activeAuction.isMine && amount - (activeAuction.isLeading ? activeAuction.currentBid : 0) > coins && <small className="market-insufficient">Votre solde ne permet pas cette mise.</small>}
          </section>
        </div>;
      })()}
    </section>
  );
}

function MarketCardArtwork({ card }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [card.imageUrl]);
  return card.imageUrl && !failed
    ? <img alt="" loading="lazy" onError={() => setFailed(true)} src={card.imageUrl} />
    : <span className="market-image-fallback" role="img" aria-label={failed ? `Image indisponible pour ${card.title}` : `Aucune image disponible pour ${card.title}`}>{failed ? "Image indisponible" : "Sans image"}</span>;
}

function AuctionCountdown({ endsAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remainingSeconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const hours = String(Math.floor(remainingSeconds / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((remainingSeconds % 3600) / 60)).padStart(2, "0");
  const seconds = String(remainingSeconds % 60).padStart(2, "0");
  return <time className={`auction-countdown${remainingSeconds < 60 ? " auction-countdown-urgent" : ""}`} dateTime={new Date(endsAt).toISOString()} aria-label={`Temps restant : ${hours} heures, ${minutes} minutes et ${seconds} secondes`}>{hours}:{minutes}:{seconds}</time>;
}

function SocialPage({ cards, onError, onAccountRefresh }) {
  const [friendState, setFriendState] = useState({ friends: [], incoming: [], outgoing: [] });
  const [trades, setTrades] = useState([]);
  const [username, setUsername] = useState("");
  const [friendId, setFriendId] = useState("");
  const [friendCards, setFriendCards] = useState([]);
  const [offerIds, setOfferIds] = useState([]);
  const [requestIds, setRequestIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const ownCards = cards.filter((card) => card.ownershipState === "owned" && card.assetId);

  const refresh = useCallback(async () => {
    const [friendResult, tradeResult] = await Promise.all([apiRequest("/friends"), apiRequest("/trades")]);
    setFriendState(friendResult);
    setTrades(tradeResult.trades);
  }, []);
  useEffect(() => {
    refresh().catch((loadError) => onError(loadError.message));
  }, [onError, refresh]);

  async function addFriend(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest("/friends/requests", { method: "POST", body: { username } });
      setUsername("");
      await refresh();
    } catch (requestError) {
      onError(requestError.message);
    } finally { setBusy(false); }
  }
  async function respondFriend(requestId, action) {
    try {
      await apiRequest(`/friends/requests/${requestId}/${action}`, { method: "POST", body: {} });
      await Promise.all([refresh(), onAccountRefresh()]);
    } catch (requestError) { onError(requestError.message); }
  }
  async function chooseFriend(event) {
    const id = event.target.value;
    setFriendId(id);
    setOfferIds([]);
    setRequestIds([]);
    if (!id) { setFriendCards([]); return; }
    try {
      const result = await apiRequest(`/friends/${id}/cards`);
      setFriendCards(result.cards);
    } catch (requestError) { onError(requestError.message); }
  }
  function toggleSelection(setIds, current, id) {
    setIds(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }
  async function proposeTrade(event) {
    event.preventDefault();
    if (!friendId || !offerIds.length || !requestIds.length) {
      onError("Les cartes des deux joueurs sont requises avant la confirmation de l’échange.");
      return;
    }
    setBusy(true);
    try {
      await apiRequest("/trades", { method: "POST", body: { friendId: Number(friendId), offerCardIds: offerIds, requestCardIds: requestIds } });
      setOfferIds([]);
      setRequestIds([]);
      await refresh();
      await onAccountRefresh();
    } catch (requestError) { onError(requestError.message); }
    finally { setBusy(false); }
  }
  async function respondTrade(trade, action) {
    try {
      await apiRequest(`/trades/${trade.id}/${action}`, { method: "POST", body: {} });
      await Promise.all([refresh(), onAccountRefresh()]);
    } catch (requestError) { onError(requestError.message); }
  }

  return (
    <section className="economy-page social-page">
      <div className="economy-heading"><div><p className="eyebrow">COLLECTIONNEURS</p><h1>Amis &amp; échanges</h1><p>Ajoutez un ami avec son pseudo puis proposez un échange : il faut au moins une carte de chaque côté.</p></div></div>
      <form className="friend-add-form" onSubmit={addFriend}>
        <label htmlFor="friend-username">Ajouter un joueur par pseudo</label><input id="friend-username" maxLength={18} onChange={(event) => setUsername(event.target.value)} placeholder="Pseudo exact" value={username} />
        <button className="primary-button" disabled={busy || !username.trim()} type="submit">Envoyer la demande <span>↗</span></button>
      </form>
      {friendState.incoming.length > 0 && <section className="social-subsection"><h2>Demandes reçues <span>{friendState.incoming.length}</span></h2><div className="social-list">{friendState.incoming.map((request) => <article className="social-row" key={request.id}><div><strong>{request.from_username}</strong><small>Demande d’amitié</small></div><button className="primary-button" onClick={() => respondFriend(request.id, "accept")} type="button">Accepter</button><button className="secondary-button" onClick={() => respondFriend(request.id, "decline")} type="button">Refuser</button></article>)}</div></section>}
      <section className="social-subsection"><h2>Mes amis <span>{friendState.friends.length}</span></h2>{friendState.friends.length ? <div className="friend-chips">{friendState.friends.map((friend) => <span className="friend-chip" key={friend.id}><SparkleMark /> {friend.username}</span>)}</div> : <p className="empty-filter">Pas encore d’ami. Envoyez une demande avec son pseudo exact.</p>}</section>
      {friendState.friends.length > 0 && <form className="trade-form" onSubmit={proposeTrade}>
        <div><p className="eyebrow">PROPOSITION SÉCURISÉE</p><h2>Créer un échange</h2><p>Toutes les cartes des deux côtés sont verrouillées jusqu’à l’acceptation, au refus ou à l’annulation.</p></div>
        <label>Avec quel ami ?<select onChange={chooseFriend} value={friendId}><option value="">Choisir un ami</option>{friendState.friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select></label>
        {friendId && <div className="trade-pickers">
          <fieldset><legend>Vos cartes à offrir · {offerIds.length}</legend><div className="trade-card-options">{ownCards.map((card) => <label className="trade-card-option" key={card.assetId}><input checked={offerIds.includes(card.assetId)} onChange={() => toggleSelection(setOfferIds, offerIds, card.assetId)} type="checkbox" /><span>{card.title}</span><small>{getRarity(card.rarity).label}</small></label>)}</div>{!ownCards.length && <small>Vous n’avez aucune carte disponible.</small>}</fieldset>
          <fieldset><legend>Cartes demandées à l’ami · {requestIds.length}</legend><div className="trade-card-options">{friendCards.map((card) => <label className="trade-card-option" key={card.assetId}><input checked={requestIds.includes(card.assetId)} onChange={() => toggleSelection(setRequestIds, requestIds, card.assetId)} type="checkbox" /><span>{card.title}</span><small>{getRarity(card.rarity).label}</small></label>)}</div>{!friendCards.length && <small>Cet ami n’a aucune carte disponible.</small>}</fieldset>
        </div>}
        {friendId && <button className="primary-button" disabled={busy || !offerIds.length || !requestIds.length} type="submit">Envoyer la proposition <span>↗</span></button>}
      </form>}
      <section className="social-subsection"><h2>Échanges en attente <span>{trades.length}</span></h2>{trades.length ? <div className="social-list">{trades.map((trade) => <article className="trade-offer-row" key={trade.id}>
        <div className="trade-offer-title"><strong>{trade.isIncoming ? trade.proposer : trade.recipient}</strong><small>{trade.isIncoming ? "vous propose" : "proposition envoyée"}</small></div>
        <p>Offre : {trade.offerCards.map((card) => card.title).join(", ")} <span>↔</span> Demande : {trade.requestCards.map((card) => card.title).join(", ")}</p>
        {trade.isIncoming ? <><button className="primary-button" onClick={() => respondTrade(trade, "accept")} type="button">Accepter l’échange</button><button className="secondary-button" onClick={() => respondTrade(trade, "decline")} type="button">Refuser</button></> : <button className="secondary-button" onClick={() => respondTrade(trade, "cancel")} type="button">Retirer</button>}
      </article>)}</div> : <p className="empty-filter">Aucune proposition en attente.</p>}</section>
    </section>
  );
}

function NotificationsPage({ onError, onNotice, onAccountRefresh, onNavigate, onMarkAllRead, compact = false, onClose }) {
  const [notifications, setNotifications] = useState([]);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const refresh = useCallback(async () => {
    const result = await apiRequest("/notifications");
    setNotifications(result.notifications);
  }, []);
  useEffect(() => { refresh().catch((error) => onError(error.message)); }, [onError, refresh]);
  async function markRead(notification) {
    try {
      await apiRequest(`/notifications/${notification.id}/read`, { method: "POST", body: {} });
      await Promise.all([refresh(), onAccountRefresh()]);
      onNotice("Notification marquée comme lue.");
    } catch (error) { onError(error.message); }
  }
  async function markAllRead() {
    if (markingAllRead || !notifications.some((notification) => notification.unread)) return;
    setMarkingAllRead(true);
    try {
      await apiRequest("/notifications/read-all", { method: "POST", body: {} });
      await Promise.all([refresh(), onAccountRefresh()]);
      onMarkAllRead?.();
      onNotice("Toutes les notifications sont marquées comme lues.");
    } catch (error) {
      onError(error.message);
    } finally {
      setMarkingAllRead(false);
    }
  }
  async function openNotification(notification) {
    try {
      if (notification.kind.startsWith("trade_")) onNavigate("trades");
      else if (notification.kind.startsWith("friend_")) onNavigate("friends");
      else if (notification.kind.startsWith("risk_duel_") || notification.kind.startsWith("risk_duo_")) onNavigate("risk-duel");
      else if (notification.kind.startsWith("battle_")) onNavigate("battle");
    } catch (error) { onError(error.message); }
  }
  return (
    <section className={`economy-page${compact ? " notification-popover" : ""}`} aria-label={compact ? "Notifications récentes" : undefined} role={compact ? "dialog" : undefined}>
      <div className="economy-heading"><div><p className="eyebrow">SUIVI DU COMPTE</p><h1>Notifications</h1><p>Enchères, mises remboursées, demandes d’amitié et échanges.</p></div><div className="notification-heading-actions">{notifications.some((notification) => notification.unread) && <button className="text-button notification-mark-all" disabled={markingAllRead} onClick={markAllRead} type="button">{markingAllRead ? "Mise à jour…" : "Tout marquer comme lu"}</button>}{compact && <button aria-label="Fermer les notifications" className="notification-popover-close" onClick={onClose} type="button">×</button>}</div></div>
      {notifications.length ? <div className="notification-list">{notifications.map((notification) => <article className={`notification-row${notification.unread ? " notification-unread" : ""}`} key={notification.id}><span><SparkleMark /></span><div><p>{notification.message}</p><small>{new Date(notification.created_at).toLocaleString("fr-FR")}</small></div>{(notification.kind.startsWith("trade_") || notification.kind.startsWith("friend_") || notification.kind.startsWith("battle_") || notification.kind.startsWith("risk_duel_") || notification.kind.startsWith("risk_duo_")) && <button className="text-button notification-open-link" onClick={() => openNotification(notification)} type="button">Ouvrir ↗</button>}{notification.unread && <button className="text-button" onClick={() => markRead(notification)} type="button">Marquer comme lu</button>}</article>)}</div> : <p className="empty-filter">Aucune notification pour le moment.</p>}
    </section>
  );
}

function GuildPage({ onError, onOpenMember }) {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const result = await apiRequest("/guild/leaderboard");
        if (!cancelled) setMembers(result.leaderboard);
      } catch (error) {
        if (!cancelled) onError(error.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [onError]);
  return (
    <section className="economy-page guild-page">
      <div className="economy-heading">
        <div><p className="eyebrow">VOTRE CERCLE DE JOUEURS</p><h1>Guilde & classement</h1><p>Comparez la valeur de vos collections avec vos amis. Ajoutez des amis pour agrandir votre classement privé.</p></div>
      </div>
      <div className="guild-score-note"><span aria-hidden="true">01</span><p><strong>Classement de collection</strong><br />Le score dépend de la rareté des cartes disponibles. Les points Battle et les pièces sont affichés séparément. Sélectionnez un joueur pour voir son profil et sa vitrine.</p></div>
      {loading ? <p className="empty-filter" role="status">Chargement du classement…</p> : (
        <ol className="guild-leaderboard">
          {members.map((member, index) => (
            <li className={`guild-member${member.isYou ? " guild-member-you" : ""}`} key={member.username}>
              <button aria-label={`Voir le profil de ${member.username}`} className="guild-member-link" onClick={() => onOpenMember(member)} type="button">
              <span className={`guild-rank${index < 3 ? ` guild-rank-${index + 1}` : ""}`}>{String(index + 1).padStart(2, "0")}</span>
              <span className="guild-avatar" aria-hidden="true">{member.username.slice(0, 1).toUpperCase()}</span>
              <span className="guild-member-name"><span className="guild-member-identity"><strong>{member.username}{member.isYou ? " · Vous" : ""}</strong>{member.isOnline && <i aria-label="En ligne" className="guild-online-indicator" title="En ligne" />}{member.countryCode && <span aria-label={countryName(member.countryCode)} className="guild-country-flag" title={countryName(member.countryCode)}>{countryFlag(member.countryCode)}</span>}</span><small>{member.topRarity ? `Meilleure rareté · ${getRarity(member.topRarity).label}` : "Aucune carte disponible"}</small></span>
              <div className="guild-stat"><strong>{member.cardCount}</strong><small>CARTES</small></div>
              <div className="guild-stat guild-score"><strong>{member.score}</strong><small>SCORE</small></div>
              <div className="guild-stat guild-coins"><strong>{member.coins.toLocaleString("fr-FR")}</strong><small>◉ PIÈCES</small></div>
              <div className="guild-stat guild-battle-points"><strong>{member.battlePoints}</strong><small>PTS BATTLE</small></div>
              </button>
            </li>
          ))}
          {!members.length && <li className="guild-empty">Le classement n’a pas pu être chargé.</li>}
        </ol>
      )}
      {!loading && members.length === 1 && <p className="guild-empty-hint">Votre guilde commence avec vous. Ajoutez des amis dans « Amis & échanges » pour les voir ici.</p>}
    </section>
  );
}

function ArticleCard({ card, featured = false, onToggleFeatured, onOpenCard, onBattleCard, onSellCard, onAuctionCard, onToggleSaleSelection, selectionMode = false, selectedForSale = false, summaryLoading = false, publicView = false }) {
  const [imageFailed, setImageFailed] = useState(false);
  const rarity = getRarity(card.rarity);
  const canSelectForSale = selectionMode && card.ownershipState === "owned" && Boolean(onToggleSaleSelection);
  function handleCardClick() {
    if (canSelectForSale) {
      onToggleSaleSelection(card.assetId);
      return;
    }
    onOpenCard?.(card);
  }
  return (
    <article
      className={`article-card rarity-${rarity.id}${canSelectForSale ? " sale-selectable" : ""}${selectedForSale ? " sale-card-selected" : ""}`}
      onClick={handleCardClick}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          handleCardClick();
        }
      }}
      role={onOpenCard || canSelectForSale ? "button" : undefined}
      tabIndex={onOpenCard || canSelectForSale ? 0 : undefined}
      aria-pressed={canSelectForSale ? selectedForSale : undefined}
      aria-label={canSelectForSale ? `${selectedForSale ? "Désélectionner" : "Sélectionner"} ${card.title} pour la vente` : onOpenCard ? `Afficher les détails de ${card.title}` : undefined}
    >
      {canSelectForSale && <span className="sale-card-selection-mark" aria-hidden="true">{selectedForSale ? "✓" : "+"}</span>}
      {onToggleFeatured && <button
        className={`feature-card${featured ? " is-featured" : ""}`}
        onClick={(event) => { event.stopPropagation(); onToggleFeatured(card.assetId || card.id); }}
        type="button"
        aria-label={featured ? `Retirer ${card.title} du profil public` : `Ajouter ${card.title} aux cartes du profil public`}
        title={featured ? "Retirer du profil public" : "Afficher sur mon profil public"}
      >{featured ? "Retirer" : "＋ Vitrine"}</button>}
      <div className="card-image">
        {canSelectForSale && <span className="sale-card-selection-label">{selectedForSale ? "Sélectionnée · cliquer pour retirer" : "＋ Sélectionner pour vendre"}</span>}
        {card.imageUrl && !imageFailed ? (
          <img alt="" loading="lazy" onError={() => setImageFailed(true)} src={card.imageUrl} />
        ) : (
          <div className="image-unavailable"><span aria-hidden="true"><BrandMark /></span><strong>{imageFailed ? "Image indisponible" : "Pas d’image pour cette carte"}</strong><small>{imageFailed ? "La miniature Wikimedia ne répond pas pour le moment." : "L’article n’a pas de miniature sur Wikipédia."}</small></div>
        )}
        <span className="card-art-shade" /><span className="rarity-pill"><RarityStars rarityId={rarity.id} />{rarity.label}</span>
        <span className="card-symbol" aria-hidden="true"><BrandMark /></span>
        {card.ownershipState === "owned" && !selectionMode && (onSellCard || onAuctionCard) && <div className="card-quick-actions" onClick={(event) => event.stopPropagation()}>
          {onSellCard && <button onClick={() => onSellCard(card)} type="button">Vendre · 1 ◉</button>}
          {onAuctionCard && <button onClick={() => onAuctionCard(card)} type="button">Mettre aux enchères</button>}
        </div>}
      </div>
      <div className="article-content">
        <h3><button className="article-title-button" onClick={(event) => { event.stopPropagation(); handleCardClick(); }} type="button">{card.title}</button></h3>
        <p className={`article-extract${summaryLoading ? " summary-loading" : ""}`}>{card.extract || (summaryLoading ? "Récupération des informations de Wikipédia…" : card.extractError || "Résumé Wikipédia indisponible pour le moment.")}</p>
        <CardStats card={card} compact />
        {!publicView && ((card.ownershipState === "owned" && (onBattleCard || onToggleSaleSelection)) || card.ownershipState !== "owned" && card.ownershipState !== undefined) && <div className="collection-card-actions">
          {card.ownershipState === "owned" && onBattleCard && <button className="card-battle-action" onClick={(event) => { event.stopPropagation(); onBattleCard(card); }} type="button">Battle</button>}
          {card.ownershipState === "auction" && <small>Aux enchères · carte verrouillée</small>}
          {card.ownershipState === "trade" && <small>Échange en attente · carte verrouillée</small>}
          {card.ownershipState === "legacy" && <small>Ancienne carte importée · non échangeable</small>}
        </div>}
        <div className="attribution">
          <span className="attribution-heading">SOURCES &amp; CRÉDITS</span>
          <a href={card.articleUrl} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">Lire sur Wikipédia ↗</a>
          {card.imageUrl && card.imageInfo ? (
            <p>
              {card.imageInfo.artist && <span>Image : {card.imageInfo.artist}. </span>}
              {card.imageInfo.credit && <span>{card.imageInfo.credit}. </span>}
              {card.imageInfo.licenseName
                ? <a href={card.imageInfo.licenseUrl || card.imageInfo.descriptionUrl} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">{card.imageInfo.licenseName} ↗</a>
                : <a href={card.imageInfo.descriptionUrl} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">Détails de l’image ↗</a>}
            </p>
          ) : card.imageUrl ? (
            <p className="attribution-warning">Crédit indisponible : {card.imageInfoError || "Wikimedia Commons n’a pas fourni les détails de licence."}{" "}
              {card.imageName && <a href={`https://fr.wikipedia.org/wiki/Fichier:${encodeURIComponent(card.imageName.replace(/ /g, "_"))}`} onClick={(event) => event.stopPropagation()} rel="noreferrer" target="_blank">Page de l’image ↗</a>}
            </p>
          ) : <p className="attribution-muted">Aucune image d’article à créditer.</p>}
        </div>
      </div>
    </article>
  );
}

function BattlePage({ cards, onOpenCard, onError, onNotice, onNavigate, onAccountRefresh }) {
  const availableCards = sortCollectionCards(cards.filter((card) => card.ownershipState === "owned" && card.assetId), "rarity-power");
  const [friends, setFriends] = useState([]);
  const [incomingFriendRequests, setIncomingFriendRequests] = useState([]);
  const [friendListUnavailable, setFriendListUnavailable] = useState(false);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [battles, setBattles] = useState([]);
  const [friendId, setFriendId] = useState("");
  const [battleId, setBattleId] = useState("");
  const [deckIds, setDeckIds] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [questionCountdown, setQuestionCountdown] = useState(null);
  const [battleFeedback, setBattleFeedback] = useState(null);
  const [answerReveal, setAnswerReveal] = useState(null);
  const [damageFlash, setDamageFlash] = useState(null);
  const feedbackTimer = useRef(null);
  const revealTimer = useRef(null);
  const damageTimer = useRef(null);
  const previousBattleLogLengths = useRef(new Map());
  const previousBattleStatuses = useRef(new Map());
  const pollErrorShown = useRef(false);
  const activeBattles = battles.filter((item) => ["active", "selecting", "pending"].includes(item.status));
  const battle = activeBattles[0] || battles.find((item) => item.id === battleId) || null;
  const isProposer = battle?.proposerId === battle?.myId;
  const myDeck = battle ? (isProposer ? battle.proposerDeck : battle.recipientDeck) : [];
  const opponentDeck = battle ? (isProposer ? battle.recipientDeck : battle.proposerDeck) : [];
  const myHp = battle?.hitPoints?.[battle.myId] || 0;
  const opponentId = battle ? (isProposer ? battle.recipientId : battle.proposerId) : null;
  const opponentHp = opponentId ? battle?.hitPoints?.[opponentId] || 0 : 0;
  const myMaxHp = myDeck.reduce((sum, card) => sum + (card.defense || 0), 0) / 50;
  const opponentMaxHp = opponentDeck.reduce((sum, card) => sum + (card.defense || 0), 0) / 50;
  const isMyTurnToAnswer = battle?.status === "active" && Boolean(battle.question)
    && ((battle.turnIndex % 2 === 0 && !isProposer) || (battle.turnIndex % 2 === 1 && isProposer));
  const remainingSeconds = battle?.questionDeadline ? Math.max(0, Math.ceil((battle.questionDeadline - now) / 1000)) : 0;
  const activeQuestionCountdown = battle?.question && questionCountdown?.questionId === battle.question.id ? questionCountdown.remaining : 0;
  const attackerLabel = battle?.attackerId === battle?.proposerId ? "Joueur 1" : "Joueur 2";
  const attackSelectionRemaining = battle?.attackSelectionDeadline ? Math.max(0, Math.ceil((battle.attackSelectionDeadline - now) / 1000)) : 0;
  const isMyAttackSelection = battle?.status === "active" && battle.phase === "attack-selection" && battle.attackerId === battle.myId;

  function showBattleFeedback(message, type = "success") {
    setBattleFeedback({ message, type });
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setBattleFeedback(null), 2200);
  }

  const refresh = useCallback(async () => {
    const [battleResponse, friendResponse] = await Promise.allSettled([apiRequest("/battles"), apiRequest("/friends")]);
    if (battleResponse.status === "rejected") throw battleResponse.reason;
    const battleResult = battleResponse.value;
    let sawNewCompletion = false;
    for (const item of battleResult.battles) {
      if (item.status === "completed" && previousBattleStatuses.current.get(item.id) !== "completed") sawNewCompletion = true;
      previousBattleStatuses.current.set(item.id, item.status);
      const previousLength = previousBattleLogLengths.current.get(item.id);
      const latestEvent = item.log.at(-1);
      if (previousLength !== undefined && item.log.length > previousLength && latestEvent?.damage > 0) {
        setDamageFlash({ playerId: latestEvent.defender, damage: latestEvent.damage, id: `${item.id}-${latestEvent.questionId}` });
        window.clearTimeout(damageTimer.current);
        damageTimer.current = window.setTimeout(() => setDamageFlash(null), 1350);
      }
      previousBattleLogLengths.current.set(item.id, item.log.length);
    }
    setBattles(battleResult.battles);
    if (sawNewCompletion) onAccountRefresh().catch(onError);
    if (friendResponse.status === "fulfilled") {
      setFriends(Array.isArray(friendResponse.value.friends) ? friendResponse.value.friends : []);
      setIncomingFriendRequests(Array.isArray(friendResponse.value.incoming) ? friendResponse.value.incoming : []);
      setFriendListUnavailable(false);
      setFriendsLoaded(true);
    } else {
      try {
        const tradeResponse = await apiRequest("/trades");
        setFriends(Array.isArray(tradeResponse.friends) ? tradeResponse.friends : []);
        setIncomingFriendRequests([]);
        setFriendListUnavailable(!Array.isArray(tradeResponse.friends));
      } catch {
        setFriends([]);
        setIncomingFriendRequests([]);
        setFriendListUnavailable(true);
      }
      setFriendsLoaded(true);
    }
    setNow(Date.now());
    pollErrorShown.current = false;
  }, [onAccountRefresh, onError]);

  useEffect(() => {
    if (battle?.status !== "active" || !battle.question?.id) {
      setQuestionCountdown(null);
      return undefined;
    }
    let remaining = 3;
    setQuestionCountdown({ questionId: battle.question.id, remaining });
    const countdown = window.setInterval(() => {
      remaining -= 1;
      setQuestionCountdown(remaining > 0 ? { questionId: battle.question.id, remaining } : null);
      if (remaining <= 0) window.clearInterval(countdown);
    }, 1000);
    return () => window.clearInterval(countdown);
  }, [battle?.id, battle?.question?.id, battle?.status]);

  useEffect(() => () => {
    window.clearTimeout(feedbackTimer.current);
    window.clearTimeout(revealTimer.current);
    window.clearTimeout(damageTimer.current);
  }, []);

  useEffect(() => {
    refresh().catch((error) => {
      if (!pollErrorShown.current) showBattleFeedback(error.status === 404
        ? "Le serveur local ne connaît pas encore le mode Battle. Fermez Wiki Wonders puis relancez start.bat pour charger sa version à jour."
        : error.message, "error");
      pollErrorShown.current = true;
    });
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh().catch((error) => {
        if (!pollErrorShown.current) showBattleFeedback(error.status === 404
          ? "Le serveur local ne connaît pas encore le mode Battle. Fermez Wiki Wonders puis relancez start.bat pour charger sa version à jour."
          : error.message, "error");
        pollErrorShown.current = true;
      });
    }, 1500);
    const clock = window.setInterval(() => setNow(Date.now()), 500);
    return () => { window.clearInterval(poll); window.clearInterval(clock); };
  }, [onError, refresh]);

  useEffect(() => {
    if (battle?.id) setBattleId(battle.id);
  }, [battle?.id]);

  useEffect(() => {
    if (battle?.id !== battleId) return;
    const selected = isProposer ? battle?.proposerDeck : battle?.recipientDeck;
    setDeckIds(selected?.length === 3 ? selected.map((card) => card.assetId) : []);
  }, [battle?.id, battle?.status, battleId, isProposer]);

  async function runAction(action, notice) {
    setBusy(true);
    try {
      const result = await action();
      if (result?.id) setBattleId(result.id);
      await refresh();
      if (typeof notice === "function") {
        if (result.answerReveal) {
          setAnswerReveal({
            ...result.answerReveal,
            roundReward: result.roundReward || null,
            coinReward: result.battle?.winnerId === result.battle?.myId ? result.coinReward : 0,
          });
          window.clearTimeout(revealTimer.current);
          revealTimer.current = window.setTimeout(() => setAnswerReveal(null), 2300);
        } else {
          showBattleFeedback(notice(result));
        }
      }
      else if (notice) showBattleFeedback(notice);
    } catch (error) {
      showBattleFeedback(error.status === 404
        ? "Le serveur local ne connaît pas encore cette action Battle. Fermez Wiki Wonders puis relancez start.bat."
        : error.message, "error");
    } finally {
      setBusy(false);
    }
  }

  function toggleDeckCard(assetId) {
    setDeckIds((current) => current.includes(assetId)
      ? current.filter((id) => id !== assetId)
      : current.length < 3 ? [...current, assetId] : current);
  }

  function leaveBattle() {
    if (!battle) return;
    if (!window.confirm("Quitter cette battle ? Votre adversaire remportera le duel et gagnera des points Battle.")) return;
    runAction(() => apiRequest(`/battles/${battle.id}/forfeit`, { method: "POST", body: {} }), "Vous avez quitté la battle.");
  }

  return (
    <section className="battle-arena">
      <header className="battle-arena-heading">
        <div><p className="eyebrow">{battle?.status === "active" ? "DUEL EN COURS" : "ARÈNE MULTIJOUEUR · DUEL ENTRE AMIS"}</p><h1>Battle</h1>{battle?.status !== "active" && <p>Construisez votre deck, défendez vos articles Wikipédia et gardez vos PV.</p>}</div>
        <div className="battle-heading-actions">
          <span className="battle-live-badge"><i /> DUEL EN LIGNE</span>
          {battle && ["selecting", "active"].includes(battle.status) && <button className="secondary-button battle-leave-button" disabled={busy} onClick={leaveBattle} type="button">Quitter la battle</button>}
        </div>
      </header>
      {battle?.status !== "active" && <div className="battle-rules-strip" aria-label="Règles du duel">
        <span><b>01</b><strong>3 cartes par joueur</strong></span>
        <span><b>02</b><strong>24 questions · 8 tours</strong></span>
        <span><b>03</b><strong>Choisissez une carte d’attaque à chaque tour</strong></span>
        <span><b>04</b><strong>15 à 30 points pour chaque tour gagné</strong></span>
      </div>}
      {battle?.status !== "active" && availableCards.length < 3 && <p className="battle-setup-note">Il vous faut au moins trois cartes disponibles pour rejoindre un duel.</p>}
      {battle?.status !== "active" && <section className="battle-challenge-panel">
        <div><span className="battle-panel-icon"><NavIcon name="battle" /></span><div><p className="eyebrow">LANCER UN DUEL</p><h2>Défiez un ami</h2><small>Une invitation lui sera envoyée dans ses notifications.</small></div></div>
        <div className="battle-challenge-actions"><select aria-label="Choisir un ami à défier" disabled={!friendsLoaded || !friends.length} onChange={(event) => setFriendId(event.target.value)} value={friendId}><option value="">{friendsLoaded ? "Choisir un ami…" : "Chargement des amis…"}</option>{friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select><button className="primary-button" disabled={busy || !friendId || availableCards.length < 3} onClick={() => runAction(() => apiRequest("/battles", { method: "POST", body: { friendId: Number(friendId) } }), "Invitation de duel envoyée.")} type="button">Envoyer le défi <span>↗</span></button></div>
      </section>}
      {battle?.status !== "active" && friendsLoaded && !friends.length && <div className="battle-friends-empty" role="status">
        <p>{friendListUnavailable ? "La liste d’amis est momentanément inaccessible." : incomingFriendRequests.length ? `${incomingFriendRequests.length} demande${incomingFriendRequests.length > 1 ? "s" : ""} d’amitié en attente : acceptez-la avant de pouvoir lancer un duel.` : "Seuls les amis dont la demande a été acceptée peuvent être défiés."}</p>
        <button className="text-button" onClick={() => onNavigate("friends")} type="button">{incomingFriendRequests.length ? "Accepter une demande" : "Gérer mes amis"} <span aria-hidden="true">↗</span></button>
      </div>}
      {!battle && <div className="battle-empty-state"><span className="battle-empty-mark"><NavIcon name="battle" /></span><h2>L’arène vous attend.</h2><p>Défiez un ami dans la liste ci-dessus. Il recevra une invitation à accepter avant le choix des cartes.</p></div>}
      {battle?.status === "pending" && <section className="battle-invitation-card"><span className="battle-invitation-mark"><NavIcon name="battle" /></span><div><p className="eyebrow">INVITATION DE DUEL</p><h2>{battle.isIncoming ? `${battle.proposer} vous défie !` : `Défi envoyé à ${battle.recipient}`}</h2><p>{battle.isIncoming ? "Acceptez pour rejoindre l’arène et choisir vos trois cartes." : "En attente de la réponse de votre ami."}</p></div><div className="battle-invitation-actions">{battle.isIncoming ? <><button className="primary-button" disabled={busy || availableCards.length < 3} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/accept`, { method: "POST", body: {} }), "Défi accepté. Choisissez vos trois cartes.")} type="button">Accepter le duel</button><button className="secondary-button" disabled={busy} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/decline`, { method: "POST", body: {} }), "Invitation refusée.")} type="button">Refuser</button></> : <button className="secondary-button" disabled={busy} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/cancel`, { method: "POST", body: {} }), "Invitation de duel annulée.")} type="button">Annuler le défi</button>}</div></section>}
      {battle?.status === "selecting" && <section className="battle-deck-builder">
        <div className="battle-section-heading"><div><p className="eyebrow">PHASE 1 · COMPOSITION DU DECK</p><h2>Choisissez trois cartes</h2><p>Votre défense totale détermine vos points de vie. L’attaque détermine les dégâts si l’adversaire se trompe.</p></div><span className="battle-deck-count">{myDeck.length === 3 ? 3 : deckIds.length}<small> / 3</small></span></div>
        {myDeck.length === 3 ? <p className="battle-waiting-note"><span className="spinner" /> Deck verrouillé · en attente de la sélection adverse…</p> : <>
          <button className="primary-button battle-lock-deck" disabled={busy || deckIds.length !== 3} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/deck`, { method: "POST", body: { assetIds: deckIds } }), "Votre deck est prêt. En attente de votre adversaire.")} type="button">{busy ? "Validation…" : `Valider le deck · ${deckIds.length}/3`} <span>↗</span></button>
          <div className="battle-deck-picker">{availableCards.map((card) => <button aria-pressed={deckIds.includes(card.assetId)} className={`battle-deck-option rarity-${getRarity(card.rarity).id}${deckIds.includes(card.assetId) ? " battle-deck-option-selected" : ""}`} disabled={!deckIds.includes(card.assetId) && deckIds.length >= 3} key={card.assetId} onClick={() => toggleDeckCard(card.assetId)} type="button">
            <span className="battle-deck-option-art">{card.imageUrl ? <img alt="" src={card.imageUrl} /> : <span>Image indisponible</span>}<i>{deckIds.includes(card.assetId) ? "✓" : String(deckIds.length + 1).padStart(2, "0")}</i><b>{getRarity(card.rarity).label}</b></span><strong>{card.title}</strong><small>ATQ {card.attack || 0} <b>·</b> DÉF {card.defense || 0}</small>
          </button>)}</div>
        </>}
      </section>}
      {(battle?.status === "active" || battle?.status === "completed") && <section className={`battle-match${battle.status === "completed" ? " battle-match-complete" : ""}${battle.status === "active" ? " battle-match-active" : ""}`}>
        <div className="battle-player-bars">
          {[{ name: isProposer ? battle.proposer : battle.recipient, id: battle.myId, hp: myHp, max: myMaxHp, yours: true }, { name: isProposer ? battle.recipient : battle.proposer, id: opponentId, hp: opponentHp, max: opponentMaxHp, yours: false }].map((player) => <div className={`battle-player-hp${player.yours ? " battle-player-yours" : ""}`} key={player.name}>
            {damageFlash?.playerId === player.id && <span className="battle-damage-float" key={damageFlash.id}>−{damageFlash.damage} PV</span>}
            <span className="battle-player-avatar">{player.name.slice(0, 1).toUpperCase()}</span><div className="battle-player-hp-copy"><span>{player.name}{player.yours && <b> VOUS</b>}</span><div className="battle-hp-track"><i style={{ width: `${player.max ? Math.max(0, player.hp / player.max * 100) : 0}%` }} /></div></div><strong>{player.hp}<small> PV</small></strong>
          </div>)}
          <span className="battle-arena-vs">VS</span>
        </div>
        {battle.status === "active" && <div className="battle-decks-display" aria-label="Cartes engagées dans le duel">
          {[{ name: isProposer ? "Joueur 1 · vous" : "Joueur 2 · vous", deck: myDeck, yours: true }, { name: isProposer ? "Joueur 2 · adversaire" : "Joueur 1 · adversaire", deck: opponentDeck, yours: false }].map((player) => <div className={`battle-visible-deck${player.yours ? " battle-visible-deck-yours" : ""}`} key={player.name}>
            <strong>{player.name}</strong><div>{player.deck.map((card, index) => <span className={`battle-visible-card rarity-${getRarity(card.rarity).id}`} key={card.assetId}><i>{card.imageUrl ? <img alt="" src={card.imageUrl} /> : <BrandMark />}</i><small>{index + 1}. {card.title}</small></span>)}</div>
          </div>)}
        </div>}
        {battle.status === "completed" && <div className="battle-score-strip" aria-label="Récompense en points Battle, distincte des pièces"><span>{isProposer ? battle.proposer : battle.recipient}<strong>{battle.points?.[battle.myId] || 0}<small> PTS BATTLE</small></strong></span><small>RÉCOMPENSE DU DUEL</small><span>{isProposer ? battle.recipient : battle.proposer}<strong>{battle.points?.[opponentId] || 0}<small> PTS BATTLE</small></strong></span></div>}
        {battle.status === "completed" && battle.winnerId && <p className="battle-round-reward" role="status">{battle.winnerId === battle.myId ? "Vous avez remporté" : `${battle.winnerId === battle.proposerId ? battle.proposer : battle.recipient} a remporté`} {battle.coinReward || 0} pièces et {battle.points[battle.winnerId]} points Battle{battle.forfeitedBy ? " (sans pièces pour l’abandon)." : "."}</p>}
        <div className="battle-turn-banner"><span className="battle-turn-indicator" /><span>{battle.status === "completed" ? "DUEL TERMINÉ" : battle.phase === "attack-selection" ? `TOUR ${Math.min(8, battle.turnIndex + 1)} / 8` : `QUESTION ${battle.questionIndex + 1} / 3`}</span><small>{battle.status === "active" ? battle.phase === "attack-selection" ? isMyAttackSelection ? "À VOUS DE CHOISIR" : `${attackerLabel} CHOISIT` : isMyTurnToAnswer ? "À VOUS" : "SON TOUR" : "RÉSULTAT FINAL"}</small></div>
        {answerReveal && <div className="battle-answer-reveal" role="status" aria-live="polite">
          <strong>{answerReveal.timedOut ? "Temps écoulé" : answerReveal.selectedIndex === answerReveal.correctIndex ? "Bonne réponse" : "Mauvaise réponse"}</strong>
          <span>{answerReveal.damage > 0 ? `−${answerReveal.damage} PV` : "Aucun dégât"}</span>
          {answerReveal.coinReward > 0 && <span>+{answerReveal.coinReward} pièces</span>}
          <div>{answerReveal.options.map((option, index) => <span className={`battle-answer-reveal-option${index === answerReveal.correctIndex ? " answer-correct" : ""}${index === answerReveal.selectedIndex && index !== answerReveal.correctIndex ? " answer-wrong" : ""}`} key={`${answerReveal.questionId}-${index}`}><i>{String.fromCharCode(65 + index)}</i>{option}</span>)}</div>
        </div>}
        {battle.status === "active" && battle.phase === "attack-selection" && <section className="battle-attack-picker" aria-labelledby="battle-attack-title">
          <p className="eyebrow">PHASE D’ATTAQUE · {attackerLabel.toUpperCase()}</p>
          <h2 id="battle-attack-title">{isMyAttackSelection ? "Quelle carte lance les questions ?" : `${attackerLabel} prépare son attaque`}</h2>
          <p>{isMyAttackSelection ? "La carte choisie déterminera les questions et les dégâts de ce tour." : "Votre adversaire choisit une carte parmi son deck."}</p>
          {isMyAttackSelection && !battle.attackCard ? <div className="battle-attack-options">{myDeck.map((card) => <button className={`battle-deck-option rarity-${getRarity(card.rarity).id}`} disabled={busy} key={card.assetId} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/attack-card`, { method: "POST", body: { assetId: card.assetId } }), `Carte d’attaque choisie : ${card.title}.`)} type="button"><span className="battle-deck-option-art">{card.imageUrl ? <img alt="" src={card.imageUrl} /> : <span>Image indisponible</span>}<b>{getRarity(card.rarity).label}</b></span><strong>{card.title}</strong><small>ATQ {card.attack || 0} · DÉF {card.defense || 0}</small></button>)}</div> : battle.attackCard ? <div className={`battle-attack-selected rarity-${getRarity(battle.attackCard.rarity).id}`}><span>{battle.attackCard.imageUrl ? <img alt="" src={battle.attackCard.imageUrl} /> : <BrandMark />}</span><strong>{battle.attackCard.title}</strong><small>Carte sélectionnée · préparation des questions</small></div> : <div className="battle-attack-deadline"><span className="spinner" /> Choix automatique dans {attackSelectionRemaining} s si le joueur est absent.</div>}
        </section>}
        {battle.status === "active" && battle.question && <section className={`battle-question-panel${isMyTurnToAnswer ? " battle-question-your-turn" : ""}`}>
          {activeQuestionCountdown > 0 ? <div className="battle-countdown-screen" role="status" aria-live="assertive"><span>{isMyTurnToAnswer ? "À VOUS DE JOUER" : "AU TOUR DE L’ADVERSAIRE"}</span><strong key={activeQuestionCountdown}>{activeQuestionCountdown}</strong></div> : <>
            <div className="battle-question-topline"><span className={`battle-difficulty battle-difficulty-${battle.question.difficulty.toLowerCase()}`}>QUESTION {battle.questionIndex + 1} / 3 · {battle.question.difficulty.toUpperCase()}</span><span className={`battle-question-timer${remainingSeconds <= 8 ? " battle-question-timer-urgent" : ""}`}><i />{String(Math.floor(remainingSeconds / 60)).padStart(2, "0")}:{String(remainingSeconds % 60).padStart(2, "0")}</span></div>
            <div className="battle-attacking-card"><span>{battle.question.attackCard?.imageUrl ? <img alt="" src={battle.question.attackCard.imageUrl} /> : <NavIcon name="collection" />}</span><div><small>CARTE DU QUIZ</small><strong>{battle.question.sourceTitle || battle.question.attackCard?.title}</strong></div>{battle.question.sourceUrl && <a href={battle.question.sourceUrl} rel="noreferrer" target="_blank" aria-label="Ouvrir la source Wikipédia">↗</a>}</div>
            {battle.question.liveSourceError && <p className="battle-live-source-warning" role="status">⚠ Contenu Wikipédia à jour indisponible pour cette carte ({battle.question.liveSourceError}) : question basée sur les données déjà enregistrées.</p>}
            {battle.question.unavailable ? <div className="battle-question-unavailable" role="status">
              <p>{battle.question.prompt}</p>
              {isMyTurnToAnswer && <button className="secondary-button" disabled={busy} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/answer`, { method: "POST", body: { questionId: battle.question.id, answerIndex: -1 } }), () => "Question ignorée : aucun dégât infligé.")} type="button">Passer sans pénalité</button>}
            </div> : <>
              <div className="battle-question-copy"><span>{isMyTurnToAnswer ? "À VOUS DE JOUER" : "À L’ADVERSAIRE DE JOUER"}</span><h2 className="battle-question-prompt">{battle.question.prompt}</h2></div>
              {battle.question.excerpt && <blockquote className="battle-question-clue">{battle.question.excerpt}</blockquote>}
              <div className="battle-answer-heading"><span>CHOISISSEZ UNE RÉPONSE</span><small>4 choix</small></div>
              <div className="battle-answer-grid">{battle.question.options.map((option, index) => <button className="battle-answer-option" disabled={!isMyTurnToAnswer || busy} key={`${option}-${index}`} onClick={() => runAction(() => apiRequest(`/battles/${battle.id}/answer`, { method: "POST", body: { questionId: battle.question.id, answerIndex: index } }), (result) => `${result.timedOut ? `Temps écoulé : vous perdez ${result.damage} PV.` : result.correct ? "Bonne réponse : aucun dégât !" : `Mauvaise réponse : vous perdez ${result.damage} PV.`}${result.roundReward ? ` Tour gagné : +${result.roundReward.points} points.` : ""}`)} type="button"><i>{String.fromCharCode(65 + index)}</i><span>{option}</span></button>)}</div>
            </>}
            <div className="battle-question-footer"><span>{isMyTurnToAnswer ? "À vous de répondre" : "En attente de l’adversaire"}</span></div>
          </>}
        </section>}
        {battle.status === "active" && !battle.question && battle.phase !== "attack-selection" && <p className="battle-waiting-note"><span className="spinner" /> Synchronisation du prochain tour…</p>}
        {battle.status === "completed" && <div className="battle-result-banner"><span className="battle-result-icon"><SparkleMark /></span><p className="eyebrow">LA BATAILLE EST FINIE</p><h2>{battle.forfeitedBy ? battle.forfeitedBy === battle.myId ? "Battle quittée" : "Victoire par abandon" : myHp === opponentHp ? "Égalité parfaite" : myHp > opponentHp ? "Victoire !" : "Défaite"}</h2><p>{battle.forfeitedBy ? battle.forfeitedBy === battle.myId ? `Votre adversaire remporte ${battle.points?.[battle.winnerId] || 0} points Battle. Aucun gain de pièces pour un abandon.` : `Vous remportez ${battle.points?.[battle.winnerId] || 0} points Battle. Aucun gain de pièces pour un abandon.` : myHp === opponentHp ? "Les deux joueurs terminent avec le même nombre de points de vie. Aucune récompense n’est attribuée." : battle.winnerId === battle.myId ? `Vous avez remporté ${battle.coinReward || 0} pièces et ${battle.points?.[battle.winnerId] || 0} points Battle.` : `${battle.winnerId === battle.proposerId ? battle.proposer : battle.recipient} a remporté ${battle.coinReward || 0} pièces et ${battle.points?.[battle.winnerId] || 0} points Battle.`}</p></div>}
        <details className="battle-history"><summary>Journal du duel · {battle.log.length} réponse{battle.log.length === 1 ? "" : "s"}</summary><ol>{battle.log.map((entry, index) => <li key={`${entry.answeredAt}-${index}`}><span className={entry.correct ? "battle-log-correct" : "battle-log-wrong"}>{entry.correct ? "CORRECT" : entry.timedOut ? "TEMPS ÉCOULÉ" : `−${entry.damage} PV`}</span><span>{entry.difficulty} · {entry.cardTitle}</span>{entry.sourceUrl && <a href={entry.sourceUrl} rel="noreferrer" target="_blank">Source ↗</a>}</li>)}</ol></details>
      </section>}
      {battleFeedback && <div className={`battle-feedback-screen battle-feedback-${battleFeedback.type}`} role={battleFeedback.type === "error" ? "alert" : "status"}><span>{battleFeedback.type === "error" ? "DUEL · ATTENTION" : "DUEL · MISE À JOUR"}</span><strong>{battleFeedback.message}</strong></div>}
    </section>
  );
}

function RiskDuelPage({ cards, onError, onNotice, onNavigate, onAccountRefresh }) {
  const availableCards = sortCollectionCards(cards.filter((card) => card.ownershipState === "owned" && card.assetId), "rarity-power");
  const [duelMode, setDuelMode] = useState("solo");
  const [duelRulesMode, setDuelRulesMode] = useState(RISK_DUEL_MODES.CLASSIC);
  const [friends, setFriends] = useState([]);
  const [incomingFriendRequests, setIncomingFriendRequests] = useState([]);
  const [friendListUnavailable, setFriendListUnavailable] = useState(false);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [duels, setDuels] = useState([]);
  const [friendId, setFriendId] = useState("");
  const [duelId, setDuelId] = useState("");
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState(50);
  const [feedback, setFeedback] = useState(null);
  const [attackReveal, setAttackReveal] = useState(null);
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelLanded, setWheelLanded] = useState(false);
  const [damageFlash, setDamageFlash] = useState(null);
  const feedbackTimer = useRef(null);
  const revealTimer = useRef(null);
  const landedTimer = useRef(null);
  const damageTimer = useRef(null);
  const spinSoundStop = useRef(null);
  // Which duel id currently has a wheel-spin in progress for this client (attacker or defender,
  // whichever sees it first). While locked that duel's HP/log stay frozen at their pre-attack
  // values so neither player can see the outcome before the wheel visually lands.
  const lockedDuelIdRef = useRef(null);
  const pendingDuelItemRef = useRef(null);
  const duelsRef = useRef([]);
  const shownAttackKeys = useRef(new Set());
  const previousLogLengths = useRef(new Map());
  const previousStatuses = useRef(new Map());
  const pollErrorShown = useRef(false);

  const activeDuels = duels.filter((item) => ["active", "selecting", "pending"].includes(item.status));
  const duel = activeDuels[0] || duels.find((item) => item.id === duelId) || null;
  const isProposer = duel?.proposerId === duel?.myId;
  const myCard = duel ? (isProposer ? duel.proposerCard : duel.recipientCard) : null;
  const opponentCard = duel ? (isProposer ? duel.recipientCard : duel.proposerCard) : null;
  const myHp = duel?.hitPoints?.[duel.myId] ?? 0;
  const opponentId = duel ? (isProposer ? duel.recipientId : duel.proposerId) : null;
  const opponentHp = opponentId ? duel?.hitPoints?.[opponentId] ?? 0 : 0;
  const receivedCardTransfers = duel?.cardTransfers?.filter((transfer) => transfer.toPlayerId === duel.myId) || [];
  const lostCardTransfers = duel?.cardTransfers?.filter((transfer) => transfer.fromPlayerId === duel.myId) || [];
  const isMyTurn = duel?.status === "active" && duel.attackerId === duel.myId;
  const attackerLabel = duel?.attackerId === duel?.proposerId ? "Joueur 1" : "Joueur 2";
  const successRate = RISK_DUEL_SUCCESS_RATES[percent] ?? 0;

  function showFeedback(message, type = "success") {
    setFeedback({ message, type });
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setFeedback(null), 2200);
  }

  // Shows the casino wheel for the given duel/attack to WHICHEVER client calls it (attacker,
  // instantly from their own POST response, or opponent, once polling notices a new log entry).
  // While the wheel is locked to a duel, that duel's HP/turn stay frozen in state so neither
  // player can see the real outcome before the wheel has visually finished spinning.
  function triggerWheel(duelIdValue, entry, key) {
    shownAttackKeys.current.add(key);
    lockedDuelIdRef.current = duelIdValue;
    window.clearTimeout(revealTimer.current);
    window.clearTimeout(landedTimer.current);
    spinSoundStop.current?.();
    const anglePerPercent = 360 / 100;
    const segmentCenter = (entry.roll - 0.5) * anglePerPercent;
    const rotationToPointer = (360 - segmentCenter + 360) % 360;
    const rotation = RISK_WHEEL_BASE_TURNS * 360 + rotationToPointer;
    setWheelLanded(false);
    setWheelSpinning(false);
    setAttackReveal({ ...entry, rotation, id: key });
    spinSoundStop.current = startRiskWheelSpinSound(RISK_WHEEL_SPIN_MS);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => setWheelSpinning(true)));
    revealTimer.current = window.setTimeout(() => {
      spinSoundStop.current?.();
      spinSoundStop.current = null;
      setWheelLanded(true);
      if (entry.success) playRiskWinSound(); else playRiskLoseSound();
      if (entry.success && entry.damage) {
        setDamageFlash({ playerId: entry.defenderId, damage: entry.damage, id: key });
        window.clearTimeout(damageTimer.current);
        damageTimer.current = window.setTimeout(() => setDamageFlash(null), 1700);
      }
      if (lockedDuelIdRef.current === duelIdValue) {
        lockedDuelIdRef.current = null;
        const pendingItem = pendingDuelItemRef.current;
        pendingDuelItemRef.current = null;
        if (pendingItem) {
          const wasCompleted = previousStatuses.current.get(pendingItem.id) === "completed";
          previousStatuses.current.set(pendingItem.id, pendingItem.status);
          setDuels((prev) => {
            const next = prev.map((item) => (item.id === pendingItem.id ? pendingItem : item));
            duelsRef.current = next;
            return next;
          });
          if (pendingItem.status === "completed" && !wasCompleted) onAccountRefresh().catch(onError);
        }
      }
      landedTimer.current = window.setTimeout(() => {
        setAttackReveal(null);
        setWheelSpinning(false);
        setWheelLanded(false);
      }, 2400);
    }, RISK_WHEEL_SPIN_MS);
  }

  const applyDuelsUpdate = useCallback((riskDuels) => {
    for (const item of riskDuels) {
      if (lockedDuelIdRef.current === item.id) continue;
      const previousLength = previousLogLengths.current.get(item.id);
      const latestEvent = item.log.at(-1);
      if (previousLength !== undefined && item.log.length > previousLength && latestEvent) {
        const key = `${item.id}-turn${latestEvent.turn}`;
        if (!shownAttackKeys.current.has(key)) {
          triggerWheel(item.id, {
            percent: latestEvent.percent, rate: latestEvent.rate, roll: latestEvent.roll,
            success: latestEvent.success, damage: latestEvent.damage, defenderId: latestEvent.defenderId,
          }, key);
        }
      }
      previousLogLengths.current.set(item.id, item.log.length);
    }
    const lockedId = lockedDuelIdRef.current;
    let sawNewCompletion = false;
    const merged = riskDuels.map((item) => {
      if (lockedId != null && item.id === lockedId) {
        pendingDuelItemRef.current = item;
        const stale = duelsRef.current.find((d) => d.id === lockedId);
        return stale || item;
      }
      if (item.status === "completed" && previousStatuses.current.get(item.id) !== "completed") sawNewCompletion = true;
      previousStatuses.current.set(item.id, item.status);
      return item;
    });
    duelsRef.current = merged;
    setDuels(merged);
    if (sawNewCompletion) onAccountRefresh().catch(onError);
  }, [onAccountRefresh, onError]);

  const refresh = useCallback(async () => {
    const [duelResponse, friendResponse] = await Promise.allSettled([apiRequest("/risk-duels"), apiRequest("/friends")]);
    if (duelResponse.status === "rejected") throw duelResponse.reason;
    const result = duelResponse.value;
    applyDuelsUpdate(result.riskDuels);
    if (friendResponse.status === "fulfilled") {
      setFriends(Array.isArray(friendResponse.value.friends) ? friendResponse.value.friends : []);
      setIncomingFriendRequests(Array.isArray(friendResponse.value.incoming) ? friendResponse.value.incoming : []);
      setFriendListUnavailable(false);
      setFriendsLoaded(true);
    } else {
      try {
        const tradeResponse = await apiRequest("/trades");
        setFriends(Array.isArray(tradeResponse.friends) ? tradeResponse.friends : []);
        setIncomingFriendRequests([]);
        setFriendListUnavailable(!Array.isArray(tradeResponse.friends));
      } catch {
        setFriends([]);
        setIncomingFriendRequests([]);
        setFriendListUnavailable(true);
      }
      setFriendsLoaded(true);
    }
    pollErrorShown.current = false;
  }, [applyDuelsUpdate]);

  useEffect(() => () => {
    window.clearTimeout(feedbackTimer.current);
    window.clearTimeout(revealTimer.current);
    window.clearTimeout(landedTimer.current);
    window.clearTimeout(damageTimer.current);
    spinSoundStop.current?.();
  }, []);

  useEffect(() => {
    refresh().catch((error) => {
      if (!pollErrorShown.current) showFeedback(error.status === 404
        ? "Le serveur local ne connaît pas encore le duel du risque. Fermez Wiki Wonders puis relancez start.bat pour charger sa version à jour."
        : error.message, "error");
      pollErrorShown.current = true;
    });
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh().catch((error) => {
        if (!pollErrorShown.current) showFeedback(error.status === 404
          ? "Le serveur local ne connaît pas encore le duel du risque. Fermez Wiki Wonders puis relancez start.bat pour charger sa version à jour."
          : error.message, "error");
        pollErrorShown.current = true;
      });
    }, 1500);
    return () => window.clearInterval(poll);
  }, [refresh]);

  useEffect(() => {
    if (duel?.id) setDuelId(duel.id);
  }, [duel?.id]);

  async function runAction(action, notice, refreshAccount = false) {
    setBusy(true);
    const preAttackDuel = duel;
    try {
      const result = await action();
      if (result?.id) setDuelId(result.id);
      let revealedByWheel = false;
      if (result?.attack && preAttackDuel) {
        const key = `${preAttackDuel.id}-turn${preAttackDuel.turnIndex}`;
        if (!shownAttackKeys.current.has(key)) {
          triggerWheel(preAttackDuel.id, { ...result.attack, defenderId: result.defenderId }, key);
          revealedByWheel = true;
        }
      }
      await refresh();
      if (refreshAccount) await onAccountRefresh();
      // The attack's success/failure text must stay hidden until the wheel visually lands —
      // otherwise the attacker learns the outcome before the animation finishes.
      const showNotice = () => {
        if (typeof notice === "function") showFeedback(notice(result));
        else if (notice) showFeedback(notice);
      };
      if (revealedByWheel) window.setTimeout(showNotice, RISK_WHEEL_SPIN_MS + 80);
      else showNotice();
    } catch (error) {
      showFeedback(error.status === 404
        ? "Le serveur local ne connaît pas encore cette action du duel du risque. Fermez Wiki Wonders puis relancez start.bat."
        : error.message, "error");
    } finally {
      setBusy(false);
    }
  }

  function chooseCard(assetId) {
    if (!duel || myCard) return;
    runAction(() => apiRequest(`/risk-duels/${duel.id}/card`, { method: "POST", body: { assetId } }),
      "Carte choisie. En attente de votre adversaire.", duel.mode === RISK_DUEL_MODES.DEATHMATCH);
  }

  function attack() {
    if (!duel) return;
    runAction(() => apiRequest(`/risk-duels/${duel.id}/attack`, { method: "POST", body: { percent } }),
      (result) => result.attack.success ? `Réussi : votre adversaire perd ${result.attack.damage}% de PV !` : "Raté : aucun dégât infligé.");
  }

  function leaveDuel() {
    if (!duel) return;
    const forfeitingMessage = duel.mode === RISK_DUEL_MODES.DEATHMATCH
      ? "Quitter ce duel du risque ? Votre adversaire remportera la partie et des pièces, et récupérera votre carte si vous l’avez déjà choisie."
      : "Quitter ce duel du risque ? Votre adversaire remportera la partie et des pièces.";
    if (!window.confirm(forfeitingMessage)) return;
    runAction(() => apiRequest(`/risk-duels/${duel.id}/forfeit`, { method: "POST", body: {} }), "Vous avez quitté le duel du risque.");
  }

  return (
    <section className="battle-arena risk-arena">
      <header className="battle-arena-heading">
        <div><p className="eyebrow">{duelMode === "duo" ? "MODE ÉQUIPE · 2V2" : duel?.status === "active" ? "DUEL EN COURS" : "MINI-JEU PVP · RISQUE ET CHANCE"}</p><h1>Duel du risque</h1>{(duelMode === "duo" || duel?.status !== "active") && <p>{duelMode === "duo" ? "Jouez en équipe : quatre joueurs, une carte et des points de vie individuels, avec une cible choisie à chaque attaque." : "Choisissez une carte cosmétique, puis tentez des dégâts risqués pour faire tomber les PV adverses à zéro."}</p>}</div>
        <div className="battle-heading-actions">
          <span className="battle-live-badge"><i /> DUEL EN LIGNE</span>
          {duelMode === "solo" && duel && ["selecting", "active"].includes(duel.status) && <button className="secondary-button battle-leave-button" disabled={busy} onClick={leaveDuel} type="button">Quitter le duel</button>}
        </div>
      </header>
      <div className="risk-mode-tabs" role="group" aria-label="Choisir le mode de duel">
        <button aria-pressed={duelMode === "solo"} onClick={() => setDuelMode("solo")} type="button">Classique · 1v1</button>
        <button aria-pressed={duelMode === "duo"} onClick={() => setDuelMode("duo")} type="button">DUO · 2v2</button>
      </div>
      <div className={duelMode === "solo" ? "" : "risk-mode-panel-hidden"}>
      {duel?.status !== "active" && <div className="battle-rules-strip" aria-label="Règles du duel du risque">
        <span><b>01</b><strong>1 carte cosmétique par joueur</strong></span>
        <span><b>02</b><strong>100 % de PV chacun au départ</strong></span>
        <span><b>03</b><strong>Choisissez 5 à 90 % de dégâts à tenter</strong></span>
        <span><b>04</b><strong>Plus le risque est élevé, plus la réussite est rare</strong></span>
      </div>}
      {duel?.status !== "active" && !availableCards.length && <p className="battle-setup-note">Il vous faut au moins une carte disponible pour rejoindre un duel du risque.</p>}
      {duel?.status !== "active" && <section className="battle-challenge-panel">
        <div><span className="battle-panel-icon"><NavIcon name="dice" /></span><div><p className="eyebrow">LANCER UN DUEL</p><h2>Défiez un ami</h2><small>Une invitation lui sera envoyée dans ses notifications.</small></div></div>
        <div className="battle-challenge-actions"><select aria-label="Choisir un ami à défier" disabled={!friendsLoaded || !friends.length} onChange={(event) => setFriendId(event.target.value)} value={friendId}><option value="">{friendsLoaded ? "Choisir un ami…" : "Chargement des amis…"}</option>{friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select><select aria-label="Règles du duel" onChange={(event) => setDuelRulesMode(event.target.value)} value={duelRulesMode}><option value={RISK_DUEL_MODES.CLASSIC}>Classique · cartes conservées</option><option value={RISK_DUEL_MODES.DEATHMATCH}>Match à mort · carte transférée</option></select><button className="primary-button" disabled={busy || !friendId || !availableCards.length} onClick={() => runAction(() => apiRequest("/risk-duels", { method: "POST", body: { friendId: Number(friendId), mode: duelRulesMode } }), "Invitation de duel du risque envoyée.")} type="button">Envoyer le défi <span>↗</span></button></div>
      </section>}
      {duel?.status !== "active" && friendsLoaded && !friends.length && <div className="battle-friends-empty" role="status">
        <p>{friendListUnavailable ? "La liste d’amis est momentanément inaccessible." : incomingFriendRequests.length ? `${incomingFriendRequests.length} demande${incomingFriendRequests.length > 1 ? "s" : ""} d’amitié en attente : acceptez-la avant de pouvoir lancer un duel.` : "Seuls les amis dont la demande a été acceptée peuvent être défiés."}</p>
        <button className="text-button" onClick={() => onNavigate("friends")} type="button">{incomingFriendRequests.length ? "Accepter une demande" : "Gérer mes amis"} <span aria-hidden="true">↗</span></button>
      </div>}
      {!duel && <div className="battle-empty-state"><span className="battle-empty-mark"><NavIcon name="dice" /></span><h2>L’arène du risque vous attend.</h2><p>Défiez un ami dans la liste ci-dessus. Il recevra une invitation à accepter avant le choix des cartes.</p></div>}
      {duel?.status === "pending" && <section className="battle-invitation-card"><span className="battle-invitation-mark"><NavIcon name="dice" /></span><div><p className="eyebrow">INVITATION DE DUEL DU RISQUE</p><h2>{duel.isIncoming ? `${duel.proposer} vous défie !` : `Défi envoyé à ${duel.recipient}`}</h2><span className={`risk-mode-pill${duel.mode === RISK_DUEL_MODES.DEATHMATCH ? " risk-mode-pill-deathmatch" : ""}`}>{duel.mode === RISK_DUEL_MODES.DEATHMATCH ? "MATCH À MORT" : "DUEL CLASSIQUE"}</span><p>{duel.mode === RISK_DUEL_MODES.DEATHMATCH ? "En cas de défaite, votre carte choisie sera transférée au gagnant." : "Les cartes sont conservées, quel que soit le résultat."} {duel.isIncoming ? "Acceptez pour rejoindre l’arène et choisir votre carte." : "En attente de la réponse de votre ami."}</p></div><div className="battle-invitation-actions">{duel.isIncoming ? <><button className="primary-button" disabled={busy || !availableCards.length} onClick={() => runAction(() => apiRequest(`/risk-duels/${duel.id}/accept`, { method: "POST", body: {} }), "Défi accepté. Choisissez votre carte.")} type="button">Accepter le duel</button><button className="secondary-button" disabled={busy} onClick={() => runAction(() => apiRequest(`/risk-duels/${duel.id}/decline`, { method: "POST", body: {} }), "Invitation refusée.")} type="button">Refuser</button></> : <button className="secondary-button" disabled={busy} onClick={() => runAction(() => apiRequest(`/risk-duels/${duel.id}/cancel`, { method: "POST", body: {} }), "Invitation de duel du risque annulée.")} type="button">Annuler le défi</button>}</div></section>}
      {duel?.status === "selecting" && <section className="battle-deck-builder">
        <div className="battle-section-heading"><div><p className="eyebrow">CHOISISSEZ VOTRE CARTE</p><h2>Une carte purement cosmétique</h2><p>Toutes les cartes offrent exactement les mêmes chances et les mêmes dégâts : seule l’apparence change.</p>{duel.mode === RISK_DUEL_MODES.DEATHMATCH && <p className="risk-mode-notice">Match à mort : votre carte sera verrouillée pendant la partie et transférée à l’adversaire si vous perdez.</p>}</div></div>
        {myCard ? <p className="battle-waiting-note"><span className="spinner" /> Carte verrouillée · en attente de la sélection adverse…</p> : <div className="battle-deck-picker">{availableCards.map((card) => <button className={`battle-deck-option rarity-${getRarity(card.rarity).id}`} disabled={busy} key={card.assetId} onClick={() => chooseCard(card.assetId)} type="button">
          <span className="battle-deck-option-art">{card.imageUrl ? <img alt="" src={card.imageUrl} /> : <span>Image indisponible</span>}<b>{getRarity(card.rarity).label}</b></span><strong>{card.title}</strong><small>Carte cosmétique · aucun bonus</small>
        </button>)}</div>}
      </section>}
      {(duel?.status === "active" || duel?.status === "completed") && <section className={`battle-match${duel.status === "completed" ? " battle-match-complete" : ""}${duel.status === "active" ? " battle-match-active" : ""}`}>
        <p className="risk-duel-mode-line"><span className={`risk-mode-pill${duel.mode === RISK_DUEL_MODES.DEATHMATCH ? " risk-mode-pill-deathmatch" : ""}`}>{duel.mode === RISK_DUEL_MODES.DEATHMATCH ? "MATCH À MORT" : "DUEL CLASSIQUE"}</span>{duel.mode === RISK_DUEL_MODES.DEATHMATCH ? "La carte du perdant est transférée au gagnant." : "Les cartes restent à leurs propriétaires."}</p>
        <div className="battle-player-bars">
          {[{ name: isProposer ? duel.proposer : duel.recipient, id: duel.myId, hp: myHp, yours: true }, { name: isProposer ? duel.recipient : duel.proposer, id: opponentId, hp: opponentHp, yours: false }].map((player) => <div className={`battle-player-hp${player.yours ? " battle-player-yours" : ""}${damageFlash?.playerId === player.id ? " battle-player-hp-hit" : ""}`} key={player.name}>
            {damageFlash?.playerId === player.id && <span className="battle-damage-float" key={damageFlash.id}>−{damageFlash.damage} PV</span>}
            <span className="battle-player-avatar">{player.name.slice(0, 1).toUpperCase()}</span><div className="battle-player-hp-copy"><span>{player.name}{player.yours && <b> VOUS</b>}</span><div className="battle-hp-track"><i style={{ width: `${Math.max(0, player.hp)}%` }} /></div></div><strong>{player.hp}<small> % PV</small></strong>
          </div>)}
          <span className="battle-arena-vs">VS</span>
        </div>
        <div className="battle-decks-display risk-cards-display" aria-label="Cartes cosmétiques engagées dans le duel">
          {[{ name: isProposer ? "Joueur 1 · vous" : "Joueur 2 · vous", card: myCard, yours: true }, { name: isProposer ? "Joueur 2 · adversaire" : "Joueur 1 · adversaire", card: opponentCard, yours: false }].map((player) => player.card && <div className={`battle-visible-deck${player.yours ? " battle-visible-deck-yours" : ""}`} key={player.name}>
            <strong>{player.name}</strong><div><span className={`battle-visible-card rarity-${getRarity(player.card.rarity).id}`}><i>{player.card.imageUrl ? <img alt="" src={player.card.imageUrl} /> : <BrandMark />}</i><small>{player.card.title}</small></span></div>
          </div>)}
        </div>
        {duel.status === "completed" && duel.winnerId && <p className="battle-round-reward" role="status">{duel.winnerId === duel.myId ? "Vous avez remporté" : `${duel.winnerId === duel.proposerId ? duel.proposer : duel.recipient} a remporté`} ce duel du risque{duel.coinReward ? ` et ${duel.coinReward} pièces` : ""}{duel.forfeitedBy ? " (abandon de l’adversaire)." : "."}</p>}
        <div className="battle-turn-banner"><span className="battle-turn-indicator" /><span>{duel.status === "completed" ? "DUEL TERMINÉ" : `TOUR ${duel.turnIndex + 1}`}</span><small>{duel.status === "active" ? attackReveal ? "RÉSOLUTION EN COURS" : isMyTurn ? "À VOUS D’ATTAQUER" : `${attackerLabel} ATTAQUE` : "RÉSULTAT FINAL"}</small></div>
        {duel.status === "active" && <section className="risk-attack-panel" aria-labelledby="risk-attack-title">
          <h2 id="risk-attack-title">{attackReveal ? "La roue tranche le sort du combat…" : isMyTurn ? "Choisissez votre risque" : `${attackerLabel} choisit son attaque`}</h2>
          {isMyTurn && !attackReveal ? <>
            <div className="risk-percent-grid" role="group" aria-label="Pourcentage de dégâts tenté">{RISK_DUEL_DAMAGE_OPTIONS.map((option) => <button aria-pressed={percent === option} className={`risk-percent-option${percent === option ? " risk-percent-option-selected" : ""}`} disabled={busy} key={option} onClick={() => setPercent(option)} type="button">{option}%</button>)}</div>
            <div className="risk-percent-summary"><strong>{percent}%<small> DE DÉGÂTS TENTÉS</small></strong><span>{successRate}% de chances de réussite</span></div>
            <button className="primary-button risk-attack-button" disabled={busy || !!attackReveal} onClick={attack} type="button">{busy ? "Résolution…" : "ATTAQUER"}</button>
          </> : <p className="battle-waiting-note"><span className="spinner" /> {attackReveal ? "La roue tourne, personne ne peut attaquer tant qu’elle n’est pas arrêtée." : `En attente de l’attaque de ${attackerLabel === "Joueur 1" && isProposer ? duel.recipient : attackerLabel === "Joueur 1" ? duel.proposer : attackerLabel === "Joueur 2" && isProposer ? duel.recipient : duel.proposer}…`}</p>}
        </section>}
        {attackReveal && <div className={`risk-wheel-overlay${wheelLanded ? (attackReveal.success ? " risk-wheel-overlay-win" : " risk-wheel-overlay-lose") : ""}`} key={attackReveal.id} role="status" aria-live="assertive">
          <div className="risk-wheel-row">
            <div className={`risk-wheel-player-card${attackReveal.defenderId === opponentId ? " risk-wheel-player-attacking" : ""}${wheelLanded && attackReveal.success && attackReveal.defenderId === duel.myId ? " risk-wheel-player-hit" : ""}`}>
              <span className={`battle-visible-card rarity-${myCard ? getRarity(myCard.rarity).id : "common"}`}><i>{myCard?.imageUrl ? <img alt="" src={myCard.imageUrl} /> : <BrandMark />}</i><small>{myCard?.title}</small></span>
              <strong>VOUS</strong>
            </div>
            <div className="risk-wheel-stage">
              <div className="risk-wheel-zone">
                <div className="risk-wheel-lights" aria-hidden="true">{Array.from({ length: RISK_WHEEL_LIGHT_COUNT }, (_, index) => <i key={index} style={{ "--i": index, "--n": RISK_WHEEL_LIGHT_COUNT }} />)}</div>
                <div className="risk-wheel-pointer" aria-hidden="true" />
                <div className="risk-wheel-wrap">
                  <div className={`risk-wheel${wheelSpinning ? " risk-wheel-spinning" : ""}`} style={{ "--rate": attackReveal.rate, "--pockets": RISK_WHEEL_POCKETS, transform: `rotate(${wheelSpinning ? attackReveal.rotation : 0}deg)` }}>
                    <i className="risk-wheel-pockets" aria-hidden="true" />
                  </div>
                  <div className="risk-wheel-ball-track" aria-hidden="true"><span className={wheelSpinning ? "risk-wheel-ball-spinning" : ""} /></div>
                </div>
                <div className="risk-wheel-center"><strong>{attackReveal.percent}%</strong><small>TENTÉS</small></div>
              </div>
              {wheelLanded && <div className={`risk-wheel-result risk-wheel-result-${attackReveal.success ? "win" : "lose"}`}>
                <strong>{attackReveal.success ? `RÉUSSI · −${attackReveal.damage}% PV` : "RATÉ · AUCUN DÉGÂT"}</strong>
                <small>Jet {attackReveal.roll} / 100 · seuil de réussite {attackReveal.rate}%</small>
              </div>}
              {wheelLanded && attackReveal.success && <div className="risk-confetti" aria-hidden="true">{Array.from({ length: 30 }, (_, index) => <i className={`risk-confetti-${index % 4}`} key={index} style={{ "--i": index }} />)}</div>}
            </div>
            <div className={`risk-wheel-player-card${attackReveal.defenderId === duel.myId ? " risk-wheel-player-attacking" : ""}${wheelLanded && attackReveal.success && attackReveal.defenderId === opponentId ? " risk-wheel-player-hit" : ""}`}>
              <span className={`battle-visible-card rarity-${opponentCard ? getRarity(opponentCard.rarity).id : "common"}`}><i>{opponentCard?.imageUrl ? <img alt="" src={opponentCard.imageUrl} /> : <BrandMark />}</i><small>{opponentCard?.title}</small></span>
              <strong>{attackerLabel === "Joueur 1" && isProposer ? duel.recipient : attackerLabel === "Joueur 1" ? duel.proposer : attackerLabel === "Joueur 2" && isProposer ? duel.recipient : duel.proposer}</strong>
            </div>
          </div>
        </div>}
        {duel.status === "completed" && <div className="battle-result-banner"><span className="battle-result-icon"><SparkleMark /></span><p className="eyebrow">LE DUEL EST FINI</p><h2>{duel.forfeitedBy ? duel.forfeitedBy === duel.myId ? "Duel quitté" : "Victoire par abandon" : duel.winnerId === duel.myId ? "Victoire !" : "Défaite"}</h2><p>{duel.forfeitedBy ? duel.forfeitedBy === duel.myId ? "Votre adversaire remporte la partie." : `Vous remportez ${duel.coinReward || 0} pièces.` : duel.winnerId === duel.myId ? `Vous avez remporté ${duel.coinReward || 0} pièces.` : `${duel.winnerId === duel.proposerId ? duel.proposer : duel.recipient} a remporté ${duel.coinReward || 0} pièces.`}{receivedCardTransfers.length ? ` Carte${receivedCardTransfers.length > 1 ? "s" : ""} récupérée${receivedCardTransfers.length > 1 ? "s" : ""} : ${receivedCardTransfers.map((transfer) => `« ${transfer.title} »`).join(", ")}.` : ""}{lostCardTransfers.length ? ` Votre carte « ${lostCardTransfers[0].title} » a été transférée au gagnant.` : ""}</p></div>}
        <details className="battle-history"><summary>Journal du duel · {duel.log.length} attaque{duel.log.length === 1 ? "" : "s"}</summary><ol>{duel.log.map((entry, index) => <li key={`${entry.at}-${index}`}><span className={entry.success ? "battle-log-correct" : "battle-log-wrong"}>{entry.success ? `−${entry.damage}% PV` : "RATÉ"}</span><span>Tentative à {entry.percent}%</span></li>)}</ol></details>
      </section>}
      {feedback && (!attackReveal || wheelLanded) && <div className={`battle-feedback-screen battle-feedback-${feedback.type}`} role={feedback.type === "error" ? "alert" : "status"}><span>{feedback.type === "error" ? "DUEL DU RISQUE · ATTENTION" : "DUEL DU RISQUE · MISE À JOUR"}</span><strong>{feedback.message}</strong></div>}
      </div>
      {duelMode === "duo" && <RiskDuoSection friends={friends} availableCards={availableCards} onError={onError} onNotice={onNotice} onAccountRefresh={onAccountRefresh} />}
    </section>
  );
}

function RiskDuoSection({ friends, availableCards, onError, onNotice, onAccountRefresh }) {
  const [duos, setDuos] = useState([]);
  const [duoId, setDuoId] = useState("");
  const [teammateId, setTeammateId] = useState("");
  const [opponentOneId, setOpponentOneId] = useState("");
  const [opponentTwoId, setOpponentTwoId] = useState("");
  const [duelRulesMode, setDuelRulesMode] = useState(RISK_DUEL_MODES.CLASSIC);
  const [targetId, setTargetId] = useState("");
  const [percent, setPercent] = useState(50);
  const [busy, setBusy] = useState(false);
  const pollErrorShown = useRef(false);
  const refresh = useCallback(async () => {
    const result = await apiRequest("/risk-duos");
    setDuos(result.riskDuos);
    setDuoId((current) => current && result.riskDuos.some((item) => item.id === current)
      ? current
      : result.riskDuos.find((item) => ["pending", "selecting", "active"].includes(item.status))?.id || result.riskDuos[0]?.id || "");
    pollErrorShown.current = false;
  }, []);
  const activeDuo = duos.find((item) => item.id === duoId)
    || duos.find((item) => ["pending", "selecting", "active"].includes(item.status))
    || null;
  const myPlayer = activeDuo?.players.find((player) => player.id === activeDuo.myId);
  const receivedCardTransfers = activeDuo?.cardTransfers?.filter((transfer) => transfer.toPlayerId === activeDuo.myId) || [];
  const lostCardTransfers = activeDuo?.cardTransfers?.filter((transfer) => transfer.fromPlayerId === activeDuo.myId) || [];
  const opponents = activeDuo?.players.filter((player) => player.team !== myPlayer?.team && player.hp > 0) || [];
  const currentTarget = opponents.some((player) => player.id === Number(targetId)) ? targetId : String(opponents[0]?.id || "");
  const myTurn = activeDuo?.status === "active" && activeDuo.attackerId === activeDuo.myId;
  const successRate = RISK_DUEL_SUCCESS_RATES[percent] || 0;

  useEffect(() => {
    let cancelled = false;
    let syncing = false;
    async function sync() {
      if (syncing || document.visibilityState !== "visible") return;
      syncing = true;
      try {
        await refresh();
      } catch (error) {
        if (!cancelled && !pollErrorShown.current) {
          onError(error.message);
          pollErrorShown.current = true;
        }
      } finally {
        syncing = false;
      }
    }
    sync();
    const interval = window.setInterval(sync, 1800);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [onError, refresh]);

  async function perform(action, message, refreshAccount = false) {
    setBusy(true);
    try {
      const result = await action();
      if (result?.duel?.id) setDuoId(result.duel.id);
      await refresh();
      if (refreshAccount) await onAccountRefresh();
      if (message) onNotice(message);
      return result;
    } catch (error) {
      onError(error.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function invite(event) {
    event.preventDefault();
    const body = { teammateId: Number(teammateId), opponentIds: [Number(opponentOneId), Number(opponentTwoId)], mode: duelRulesMode };
    const result = await perform(() => apiRequest("/risk-duos", { method: "POST", body }), "Invitation 2v2 envoyée à vos trois amis.");
    if (result?.id) {
      setDuoId(result.id);
      setTeammateId("");
      setOpponentOneId("");
      setOpponentTwoId("");
    }
  }

  function answer(accept) {
    if (!activeDuo) return;
    perform(() => apiRequest(`/risk-duos/${activeDuo.id}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} }),
      accept ? "Invitation acceptée." : "Invitation 2v2 refusée.");
  }

  function chooseCard(assetId) {
    if (!activeDuo) return;
    perform(() => apiRequest(`/risk-duos/${activeDuo.id}/card`, { method: "POST", body: { assetId } }),
      "Carte verrouillée pour le duel 2v2.", activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH);
  }

  function attack() {
    if (!activeDuo) return;
    perform(() => apiRequest(`/risk-duos/${activeDuo.id}/attack`, {
      method: "POST",
      body: { percent, targetId: Number(currentTarget) },
    }), null, true).then((result) => {
      if (result?.attack) onNotice(result.attack.success
        ? `Attaque réussie : ${result.attack.damage}% de PV retirés à votre cible.`
        : "Attaque ratée : aucun dégât infligé.");
    });
  }

  function forfeit() {
    if (!activeDuo) return;
    const forfeitingMessage = activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH
      ? "Quitter ce duel 2v2 ? L’équipe adverse remportera la partie et récupérera les cartes déjà choisies par votre équipe."
      : "Quitter ce duel 2v2 ? L’équipe adverse remportera la partie.";
    if (!window.confirm(forfeitingMessage)) return;
    perform(() => apiRequest(`/risk-duos/${activeDuo.id}/forfeit`, { method: "POST", body: {} }),
      "Vous avez quitté le duel 2v2.", true);
  }

  const distinctSelections = new Set([teammateId, opponentOneId, opponentTwoId].filter(Boolean)).size === 3;
  function friendOptions(excluded) {
    return friends.filter((friend) => !excluded.includes(String(friend.id)));
  }

  return (
    <section className="risk-duo-section">
      <header className="risk-duo-heading"><div><p className="eyebrow">MODE ÉQUIPE</p><h2>Duel du risque · 2v2</h2><p>Formez une équipe avec un ami, défiez-en deux autres. Les quatre joueurs acceptent puis choisissent chacun une carte.</p></div><span className="risk-duo-badge">4 JOUEURS</span></header>
      <form className="risk-duo-invite-form" onSubmit={invite}>
        <label>Votre coéquipier<select onChange={(event) => setTeammateId(event.target.value)} value={teammateId}><option value="">Choisir un ami…</option>{friendOptions([opponentOneId, opponentTwoId]).map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select></label>
        <label>Adversaire 1<select onChange={(event) => setOpponentOneId(event.target.value)} value={opponentOneId}><option value="">Choisir un ami…</option>{friendOptions([teammateId, opponentTwoId]).map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select></label>
        <label>Adversaire 2<select onChange={(event) => setOpponentTwoId(event.target.value)} value={opponentTwoId}><option value="">Choisir un ami…</option>{friendOptions([teammateId, opponentOneId]).map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select></label>
        <label>Règles<select onChange={(event) => setDuelRulesMode(event.target.value)} value={duelRulesMode}><option value={RISK_DUEL_MODES.CLASSIC}>Classique · cartes conservées</option><option value={RISK_DUEL_MODES.DEATHMATCH}>Match à mort · cartes transférées</option></select></label>
        <button className="primary-button" disabled={busy || !availableCards.length || friends.length < 3 || !distinctSelections} type="submit">Inviter les trois joueurs <span>↗</span></button>
        <small>{friends.length < 3 ? "Il vous faut au moins trois amis acceptés pour lancer un 2v2." : duelRulesMode === RISK_DUEL_MODES.DEATHMATCH ? "En match à mort, les cartes choisies par les perdants sont transférées aux gagnants après la partie ou un abandon." : "En mode classique, chaque joueur conserve sa carte, même en cas de défaite."}</small>
      </form>

      {duos.length > 1 && <label className="risk-duo-picker">Vos duels 2v2<select onChange={(event) => setDuoId(event.target.value)} value={activeDuo?.id || ""}>{duos.map((item) => <option key={item.id} value={item.id}>{item.status === "pending" ? "En attente" : item.status === "selecting" ? "Choix des cartes" : item.status === "active" ? "En cours" : "Terminé"} · {item.players.filter((player) => player.id !== item.myId).map((player) => player.username).join(", ")}</option>)}</select></label>}
      {!activeDuo && <p className="risk-duo-empty">Aucun duel 2v2 en attente ou en cours.</p>}

      {activeDuo?.status === "pending" && <div className="risk-duo-status-card"><strong>Invitation 2v2 {activeDuo.isIncoming ? "reçue" : "envoyée"} · <span className={`risk-mode-pill${activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH ? " risk-mode-pill-deathmatch" : ""}`}>{activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH ? "MATCH À MORT" : "CLASSIQUE"}</span></strong><p className="risk-mode-notice">{activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH ? "Les cartes choisies par l’équipe perdante seront transférées à l’équipe gagnante." : "Chaque joueur conserve sa carte, quel que soit le résultat."}</p><div className="risk-duo-player-list">{activeDuo.players.map((player) => <span key={player.id}>{player.username}<small>{player.id === activeDuo.proposerId ? "Organisateur" : player.accepted ? "A accepté" : "En attente"}</small></span>)}</div>{activeDuo.isIncoming && !myPlayer?.accepted ? <div className="risk-duo-actions"><button className="primary-button" disabled={busy || !availableCards.length} onClick={() => answer(true)} type="button">Accepter le 2v2</button><button className="secondary-button" disabled={busy} onClick={() => answer(false)} type="button">Refuser</button></div> : !activeDuo.isIncoming && <button className="secondary-button" disabled={busy} onClick={() => perform(() => apiRequest(`/risk-duos/${activeDuo.id}/cancel`, { method: "POST", body: {} }), "Invitation 2v2 annulée.")} type="button">Annuler l’invitation</button>}</div>}

      {activeDuo?.status === "selecting" && <div className="risk-duo-status-card"><strong>Choisissez une carte cosmétique chacun · {activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH ? "MATCH À MORT" : "CLASSIQUE"}</strong>{activeDuo.mode === RISK_DUEL_MODES.DEATHMATCH && <p className="risk-mode-notice">Les cartes choisies sont verrouillées. Celles de l’équipe perdante seront transférées à l’équipe gagnante.</p>}<div className="risk-duo-player-list">{activeDuo.players.map((player) => <span key={player.id}>{player.username}<small>{player.card ? "Carte choisie" : "Choix attendu"}</small></span>)}</div>{myPlayer?.card ? <p className="battle-waiting-note">Votre carte est verrouillée. En attente des autres joueurs…</p> : <div className="battle-deck-picker">{availableCards.map((card) => <button className={`battle-deck-option rarity-${getRarity(card.rarity).id}`} disabled={busy} key={card.assetId} onClick={() => chooseCard(card.assetId)} type="button"><span className="battle-deck-option-art">{card.imageUrl ? <img alt="" src={card.imageUrl} /> : <span>Image indisponible</span>}<b>{getRarity(card.rarity).label}</b></span><strong>{card.title}</strong><small>Carte cosmétique · aucun bonus</small></button>)}</div>}</div>}

      {(activeDuo?.status === "active" || activeDuo?.status === "completed") && <div className="risk-duo-status-card">
        <div className="risk-duo-team-grid">{["A", "B"].map((team) => <section className="risk-duo-team" key={team}><h3>Équipe {team} {myPlayer?.team === team && <small>VOTRE ÉQUIPE</small>}</h3>{activeDuo.players.filter((player) => player.team === team).map((player) => <article className={`risk-duo-player${player.hp <= 0 ? " risk-duo-player-out" : ""}${player.id === activeDuo.attackerId ? " risk-duo-player-turn" : ""}`} key={player.id}>
          <div className="risk-duo-player-head"><strong>{player.username}{player.id === activeDuo.myId ? " · Vous" : ""}</strong><span>{player.hp > 0 ? `${player.hp}% PV` : "Éliminé"}</span></div>
          <div className="battle-hp-track"><i style={{ width: `${Math.max(0, player.hp)}%` }} /></div>
          {player.card && <div className="risk-duo-player-card"><i>{player.card.imageUrl ? <img alt="" src={player.card.imageUrl} /> : <BrandMark />}</i><span>{player.card.title}</span></div>}
          {player.id === activeDuo.attackerId && <small>{player.id === activeDuo.myId ? "À VOUS D’ATTAQUER" : "Prochain joueur"}</small>}
        </article>)}</section>)}</div>
        {activeDuo.status === "active" && <section className="risk-duo-attack">
          <h3>{myTurn ? "Choisissez votre cible et votre risque" : `Tour de ${activeDuo.players.find((player) => player.id === activeDuo.attackerId)?.username || "votre adversaire"}`}</h3>
          {myTurn ? <>
            <label>Cible<select onChange={(event) => setTargetId(event.target.value)} value={currentTarget}>{opponents.map((player) => <option key={player.id} value={player.id}>{player.username} · {player.hp}% PV</option>)}</select></label>
            <div className="risk-percent-grid" role="group" aria-label="Pourcentage de dégâts tenté">{RISK_DUEL_DAMAGE_OPTIONS.map((option) => <button aria-pressed={percent === option} className={`risk-percent-option${percent === option ? " risk-percent-option-selected" : ""}`} disabled={busy} key={option} onClick={() => setPercent(option)} type="button">{option}%</button>)}</div>
            <p className="risk-percent-summary">{percent}% de dégâts tentés · {successRate}% de réussite</p>
            <button className="primary-button risk-attack-button" disabled={busy || !currentTarget} onClick={attack} type="button">{busy ? "Résolution…" : "ATTAQUER LA CIBLE"}</button>
          </> : <p className="battle-waiting-note"><span className="spinner" /> Les joueurs jouent chacun leur tour ; les PV individuels sont mis à jour en direct.</p>}
        </section>}
        {activeDuo.status === "completed" && <p className="risk-duo-result" role="status">{activeDuo.winnerTeam === myPlayer?.team ? "Votre équipe a remporté" : "L’équipe adverse a remporté"} le 2v2{activeDuo.coinReward ? ` · ${activeDuo.coinReward} pièces pour chaque joueur gagnant` : ""}{activeDuo.forfeitedBy ? " par abandon." : "."}{receivedCardTransfers.length ? ` Carte${receivedCardTransfers.length > 1 ? "s" : ""} récupérée${receivedCardTransfers.length > 1 ? "s" : ""} : ${receivedCardTransfers.map((transfer) => `« ${transfer.title} »`).join(", ")}.` : ""}{lostCardTransfers.length ? ` Votre carte « ${lostCardTransfers[0].title} » a été transférée à l’équipe gagnante.` : ""}</p>}
        {activeDuo.status === "active" && <details className="battle-history"><summary>Journal du 2v2 · {activeDuo.log.length} attaque{activeDuo.log.length === 1 ? "" : "s"}</summary><ol>{activeDuo.log.map((entry, index) => <li key={`${entry.at}-${index}`}><span className={entry.success ? "battle-log-correct" : "battle-log-wrong"}>{entry.success ? `−${entry.damage}% PV` : "RATÉ"}</span><span>{activeDuo.players.find((player) => player.id === entry.attackerId)?.username} → {activeDuo.players.find((player) => player.id === entry.defenderId)?.username}</span></li>)}</ol></details>}
        {["selecting", "active"].includes(activeDuo.status) && <button className="secondary-button battle-leave-button" disabled={busy} onClick={forfeit} type="button">Quitter le 2v2</button>}
      </div>}
    </section>
  );
}

function ConditionCrowns({ condition }) {
  const count = getWearCrowns(condition);
  return (
    <span className={`condition-crowns crown-level-${count}`} aria-label={`${count} couronne${count > 1 ? "s" : ""} de propreté sur 5`}>
      {Array.from({ length: 5 }, (_, index) => (
        <i aria-hidden="true" className={index < count ? "crown-active" : ""} key={index}><svg viewBox="0 0 16 14"><path d="M1.5 4.5 4.8 7l3.2-5 3.2 5 3.3-2.5-1.2 7H2.7l-1.2-7Z" /><path d="M3 13h10" /></svg></i>
      ))}
    </span>
  );
}

function CardStats({ card, compact = false }) {
  const condition = getWearCondition(card.condition);
  const wear = card.wearFloat ?? 0.5;
  return (
    <div className={`player-stats${compact ? " player-stats-compact" : ""} condition-${condition.id}`} aria-label={`État ${WEAR_LABELS[condition.id]}, force ${card.power} points`}>
      <div className="player-overall">
        <strong>{card.power}</strong><span>FORCE</span>
      </div>
      <div className="player-stat-list">
        <span><b><NavIcon name="battle" /></b> ATQ <strong>{card.attack}</strong></span>
        <span><b><NavIcon name="shield" /></b> DÉF <strong>{card.defense}</strong></span>
      </div>
      <div className="wear-line">
        <span><i className="wear-gem" /> {WEAR_LABELS[condition.id]}</span>
        <ConditionCrowns condition={condition.id} />
        <strong className="wear-float">{wear.toFixed(4)}</strong>
      </div>
    </div>
  );
}

function ArticleDetail({ card, onClose }) {
  const [imageFailed, setImageFailed] = useState(false);
  const rarity = getRarity(card.rarity);
  const condition = getWearCondition(card.condition);
  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return (
    <div className={`detail-overlay rarity-${rarity.id}`} role="dialog" aria-modal="true" aria-labelledby="detail-title">
      <button className="detail-backdrop" onClick={onClose} type="button" aria-label="Fermer la fiche" />
      <section className="detail-dialog">
        <button className="pack-close detail-close" onClick={onClose} type="button" aria-label="Fermer">×</button>
        <div className="detail-art">
          {card.imageUrl && !imageFailed
            ? <img alt="" onError={() => setImageFailed(true)} src={card.imageUrl} />
            : <div className="detail-art-empty"><span><BrandMark /></span><small>IMAGE WIKIMEDIA INDISPONIBLE</small></div>}
          <div className="detail-art-wash" />
          <span className="detail-rarity"><RarityStars rarityId={rarity.id} large /><b>{rarity.label}</b></span>
          <span className={`detail-wear condition-${condition.id}`}>ÉTAT · {WEAR_LABELS[condition.id]} <ConditionCrowns condition={condition.id} /></span>
        </div>
        <div className="detail-body">
          <p className="eyebrow">FICHE DE COLLECTION · WIKI WONDERS</p>
          <h2 id="detail-title">{card.title}</h2>
          <p className="detail-description">{card.extract || card.extractError || "Résumé de l’article Wikipédia non disponible pour le moment."}</p>
          <CardStats card={card} />
          <div className="detail-sources">
            <a href={card.articleUrl} target="_blank" rel="noreferrer">Lire l’article sur Wikipédia ↗</a>
            {card.imageInfo?.artist && <span>Image : {card.imageInfo.artist}</span>}
            {card.imageInfo?.licenseName
              ? <a href={card.imageInfo.licenseUrl || card.imageInfo.descriptionUrl} target="_blank" rel="noreferrer">Licence image : {card.imageInfo.licenseName} ↗</a>
              : card.imageUrl && <span className="source-warning">Crédit d’image indisponible · les API Wikimedia n’ont pas transmis les détails.</span>}
          </div>
        </div>
      </section>
    </div>
  );
}

function RouletteTrack({ entries, winnerIndex, phase, onFinish, spinId, doubleSpeed }) {
  const viewportRef = useRef(null);
  const [offset, setOffset] = useState(0);
  const [animateReel, setAnimateReel] = useState(false);

  useEffect(() => {
    if (phase !== "rolling" || !entries.length) {
      if (phase === "sealed" || phase === "opening") {
        setOffset(0);
      }
      return undefined;
    }
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    setAnimateReel(false);
    setOffset(0);
    const frame = window.requestAnimationFrame(() => {
      const firstCard = viewport.querySelector(".reel-card");
      const itemWidth = firstCard?.getBoundingClientRect().width || 108;
      const styles = window.getComputedStyle(viewport.querySelector(".reel-track"));
      const gap = Number.parseFloat(styles.columnGap || styles.gap) || 10;
      const centerOffset = winnerIndex * (itemWidth + gap);
      setAnimateReel(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      setOffset(-centerOffset);
    });
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timeout = window.setTimeout(onFinish, reducedMotion ? 80 : getRouletteDurationMs(doubleSpeed) + 50);
    const stopSound = reducedMotion ? () => {} : startRouletteSound();
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      stopSound();
    };
  }, [phase, entries, winnerIndex, onFinish, spinId, doubleSpeed]);

  if (phase !== "rolling" && !entries.length) return null;
  return (
    <div className={`roulette-viewport ${phase === "rolling" ? "roulette-spinning" : "roulette-stopped"}${doubleSpeed ? " speed-double" : ""}`} ref={viewportRef} aria-label="Roulette de cartes">
      <div className="roulette-center-mark" />
      <div className={`reel-track${animateReel ? " reel-track-animate" : ""}`} style={{ transform: `translate3d(${offset}px, 0, 0)` }}>
        {entries.map((card, index) => {
          if (!card) return <div className="reel-card reel-empty" key={`${spinId}-${index}`} aria-hidden="true" />;
          const rarity = getRarity(card.rarity);
          return <article
            className={`reel-card rarity-${rarity.id}${index === winnerIndex ? " reel-winner" : ""}`}
            key={`${spinId}-${index}`}
            style={{ "--rarity": rarity.color }}
            title={`${card.title} · ${rarity.label}`}
            aria-hidden="true"
          >
            {!card.imageUrl && <span className="reel-placeholder"><small>IMAGE WIKIPÉDIA<br />INDISPONIBLE</small></span>}
            {card.imageUrl && <img alt="" loading="eager" onError={(event) => { event.currentTarget.style.display = "none"; }} src={card.imageUrl} />}
            <span className="reel-image-tint" />
            <span className="reel-card-shade" />
            <span className="reel-rarity-chip"><RarityStars rarityId={rarity.id} />{rarity.label}</span>
            <strong>{card.title}</strong>
            <span className="reel-card-extract">{card.extract || card.extractError || "Résumé Wikipédia indisponible."}</span>
          </article>;
        })}
      </div>
      <span className="reel-instruction">LES ARTICLES WIKIPÉDIA DÉFILENT — LE TIRAGE APPROCHE…</span>
    </div>
  );
}

function PackOpening({ box, cards, phase, shownCount, viewedIndex, entries, winnerIndex, spinId, doubleSpeed, onToggleDoubleSpeed, onOpenBox, onNextCard, onPreviousCard, onSelectCard, onCollect, onClose, onFinishSpin, onSkip, onOpenCard }) {
  const shownCard = viewedIndex >= 0 ? cards[viewedIndex] : null;
  const activeCard = shownCard;
  const rarity = activeCard ? getRarity(activeCard.rarity) : null;
  const sparkCount = rarity ? [5, 8, 12, 16, 20, 26, 32][RARITY_STARS[rarity.id] - 1] : 8;
  const burstCount = phase === "opening" ? 18 : sparkCount;
  return (
    <div className={`pack-overlay phase-${phase}${rarity ? ` rarity-${rarity.id}` : ""} box-theme-${box.theme}`} role="dialog" aria-modal="true" aria-labelledby="pack-title">
      <div className="pack-backdrop" />
      <div className="pack-dialog">
        {
          <>
            <div className="pack-topline"><span>WIKI WONDERS <i><BrandMark /></i> <b>{box.label.toUpperCase()}</b></span><span>{phase === "opening" && !cards.length ? "PRÉPARATION DU TIRAGE" : phase === "sealed" || phase === "opening" ? `PAQUET GRATUIT · ${cards.length} CARTES` : `${String(shownCount).padStart(2, "0")} / ${String(cards.length).padStart(2, "0")}`}</span></div>
            <button className="pack-close" onClick={onClose} type="button" aria-label="Fermer le paquet">×</button>
            <div key={`${phase}-${spinId}-${viewedIndex}`} className={`pack-stage ${phase}${rarity ? ` rarity-${rarity.id}` : ""}`} style={rarity ? { "--rarity": rarity.color } : undefined}>
              {phase === "rolling" ? (
                <RouletteTrack entries={entries} winnerIndex={winnerIndex} phase={phase} onFinish={onFinishSpin} spinId={spinId} doubleSpeed={doubleSpeed} />
              ) : phase === "revealed" && shownCard ? (
                <article
                  key={shownCard.id}
                  className={`reveal-card rarity-${rarity.id}`}
                  style={{ "--rarity": rarity.color, "--foil-a": rarity.color, "--foil-b": `color-mix(in srgb, ${rarity.color} 58%, #110d1c)` }}
                  onClick={() => onOpenCard(shownCard)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpenCard(shownCard);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Afficher la fiche détaillée de ${shownCard.title}`}
                >
                  <div className="reveal-art">
                    {shownCard.imageUrl ? <img alt="" onLoad={(event) => {
                      const image = event.currentTarget;
                      const frame = image.parentElement;
                      if (!frame || !image.naturalWidth || !image.naturalHeight) return;
                      const imageRatio = image.naturalWidth / image.naturalHeight;
                      const frameRatio = frame.clientWidth / frame.clientHeight;
                      image.classList.toggle("reveal-image-cropped", imageRatio < frameRatio * 0.7 || imageRatio > frameRatio * 1.4);
                    }} src={shownCard.imageUrl} /> : <div className="reveal-no-image"><span><BrandMark /></span><small>IMAGE NON DISPONIBLE</small></div>}
                    <span className="reveal-rarity"><RarityStars rarityId={rarity.id} /> {rarity.label.toUpperCase()}</span>
                  </div>
                  <div className="reveal-info">
                    <span>CARTE {String(viewedIndex + 1).padStart(2, "0")} · FICHE WIKI</span>
                    <h3>{shownCard.title}</h3>
                    <p>{shownCard.extract || shownCard.extractError || "Résumé Wikipédia indisponible pour le moment."}</p>
                    <CardStats card={shownCard} />
                  </div>
                </article>
              ) : phase === "skipping" ? (
                <div className="skip-warp" aria-hidden="true"><span><SparkleMark /></span><strong>RÉVÉLATION</strong></div>
              ) : (
                <div className={`sealed-pack ${phase}`}>
                  <div className="pack-card-stack" aria-hidden="true"><i /><i /><i><BrandMark /></i></div>
                  <span className="pack-star pack-star-a"><SparkleMark /></span><span className="pack-star pack-star-b"><SparkleMark /></span>
                  <div className="pack-emblem">{box.icon}<BrandMark /></div>
                  <strong>{phase === "opening" ? "LES CARTES SE MÉLANGENT…" : box.label.toUpperCase()}</strong>
                  <small>{phase === "opening" ? "LE TIRAGE SE PRÉPARE…" : `${cards.length} CARTES · 1 ROULETTE`}</small>
                </div>
              )}
              {(phase === "opening" || phase === "revealed") && <div key={shownCard?.id || phase} className={`burst-effects burst-${phase}`} aria-hidden="true">
                <span className="burst-flash" /><span className="burst-ring burst-ring-one" /><span className="burst-ring burst-ring-two" />
                {Array.from({ length: burstCount }, (_, index) => (
                  <i className="burst-particle" key={index} style={{
                    "--angle": `${index * (360 / burstCount) + (index * 37 % 19)}deg`,
                    "--distance": `${phase === "opening" ? 120 + (index * 29 % 290) : 150 + (index * 37 % 390)}px`,
                    "--particle-delay": `${index % 13 * (phase === "opening" ? 42 : 30)}ms`,
                    "--particle-size": `${5 + (index * 11 % 15)}px`,
                  }} />
                ))}
              </div>}
            </div>
            <div className="pack-status">
              <p className="eyebrow">{phase === "sealed" || phase === "opening" ? box.tagline : phase === "rolling" ? `ROULETTE · ${shownCount + 1} SUR ${cards.length}` : phase === "skipping" ? "LE TIRAGE S’ACCÉLÈRE" : `CARTE ${String(viewedIndex + 1).padStart(2, "0")} SUR ${String(shownCount).padStart(2, "0")}`}</p>
              <h2 id="pack-title">{phase === "sealed" ? `Prêt·e à ouvrir le paquet ${box.name.toLowerCase()} ?` : phase === "opening" ? "Les cartes sont mélangées…" : phase === "rolling" ? "Le tirage est en approche." : phase === "skipping" ? "La carte arrive…" : `${rarity?.label} · ${shownCard?.title}`}</h2>
              <p>{phase === "sealed" ? `${box.description} ${cards.length} cartes inédites, sans achat.` : phase === "opening" ? "Le tirage se prépare pendant l’animation." : phase === "rolling" ? "Les cartes Wikipédia défilent face visible ; la carte gagnante s’agrandit à l’arrêt." : phase === "skipping" ? "Encore un instant…" : <>Une carte unique dans ce tirage · <RarityStars rarityId={rarity.id} /></>}</p>
              {phase === "revealed" && shownCard && <div className="reveal-credit">
                <a href={shownCard.articleUrl} target="_blank" rel="noreferrer">Article Wikipédia ↗</a>
                {shownCard.imageInfo?.artist && <span>Image : {shownCard.imageInfo.artist}</span>}
                {shownCard.imageInfo?.licenseName && <a href={shownCard.imageInfo.licenseUrl || shownCard.imageInfo.descriptionUrl} target="_blank" rel="noreferrer">{shownCard.imageInfo.licenseName} ↗</a>}
                {shownCard.imageUrl && !shownCard.imageInfo && <span>Crédit image indisponible</span>}
              </div>}
            </div>
            <div className="pack-bottom">
              <div className="pack-progress" aria-label={`${shownCount} cartes révélées sur ${cards.length}`}>
                {cards.map((card, index) => <button
                  aria-current={index === viewedIndex && phase === "revealed" ? "true" : undefined}
                  aria-label={index < shownCount ? `Revenir à la carte ${index + 1} : ${card.title}` : `Carte ${index + 1} non révélée`}
                  className={index < shownCount ? `progress-revealed rarity-${getRarity(card.rarity).id}${index === viewedIndex && phase === "revealed" ? " progress-selected" : ""}` : index === shownCount && phase === "rolling" ? "progress-current" : ""}
                  disabled={index >= shownCount || phase !== "revealed"}
                  key={card.id}
                  onClick={() => onSelectCard(index)}
                  title={index < shownCount ? `Revenir à ${card.title}` : "Carte non révélée"}
                  type="button"
                />)}
              </div>
              {phase === "sealed" && <button className="primary-button reveal-action" onClick={onOpenBox} type="button">Ouvrir le paquet <span><SparkleMark /></span></button>}
              {phase === "opening" && <p className="waiting-caption" role="status"><span className="spinner" /> Le paquet se déchire, le tirage arrive…</p>}
              {phase === "rolling" && <p className="waiting-caption" role="status"><span className="spinner" /> La roulette ralentit…</p>}
              {(phase === "rolling" || phase === "opening" && cards.length > 0) && <button className="skip-draw-button" onClick={onSkip} type="button">Passer le tirage <span aria-hidden="true">»</span></button>}
              {phase === "revealed" && <div className="card-navigation">
                <button className="card-step-button" disabled={viewedIndex <= 0} onClick={onPreviousCard} type="button" aria-label="Afficher la carte précédente">←</button>
                <span>{String(viewedIndex + 1).padStart(2, "0")} / {String(cards.length).padStart(2, "0")} <small>· {shownCount} révélée{shownCount > 1 ? "s" : ""}</small></span>
                {shownCount < cards.length
                  ? <button className="primary-button reveal-action" onClick={onNextCard} type="button">Tirer la suivante <span><SparkleMark /></span></button>
                  : <button className="primary-button reveal-action" onClick={onCollect} type="button">Ajouter à ma collection <span><SparkleMark /></span></button>}
              </div>}
            </div>
          </>
        }
      </div>
    </div>
  );
}

function AvatarBadge({ avatarId, avatarImage, fallback }) {
  if (avatarImage) return <div className="profile-avatar profile-avatar-uploaded" aria-hidden="true"><img alt="" src={avatarImage} /></div>;
  const avatar = getAvatar(avatarId);
  if (avatar) {
    return <div className="profile-avatar profile-avatar-preset" aria-hidden="true" style={{ "--avatar-color": avatar.color, "--avatar-deep": avatar.deep }}><span>{avatar.icon}</span></div>;
  }
  return <div className="profile-avatar" aria-hidden="true">{(fallback || "W").slice(0, 1).toUpperCase()}</div>;
}

function LevelBadge({ level, progress, xpIntoLevel, xpForNextLevel, compact, minimal }) {
  if (minimal) {
    return <div className="level-badge level-badge-minimal" title={`Niveau ${level}`}><span className="level-badge-number">Niv. {level}</span></div>;
  }
  const percent = Math.round((progress || 0) * 100);
  return (
    <div className={`level-badge${compact ? " level-badge-compact" : ""}`} title={`Niveau ${level} · ${xpIntoLevel} / ${xpForNextLevel} XP`}>
      <span className="level-badge-number">Niv. {level}</span>
      <div className="level-badge-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`Progression vers le niveau ${level + 1}`}>
        <i style={{ width: `${percent}%` }} />
      </div>
      {!compact && <span className="level-badge-xp">{xpIntoLevel} / {xpForNextLevel} XP</span>}
    </div>
  );
}

function PlayerStatsPanel({ level, progress, xpIntoLevel, xpForNextLevel, cardCount, totalAttack, totalDefense, totalPower, coins, battlePoints, minimalLevel }) {
  const stats = [
    { id: "collection", label: "Cartes possédées", value: cardCount, max: 100, icon: "▤" },
    { id: "attack", label: "Attaque moyenne", value: Math.round(totalAttack / 100), max: 100, icon: "↗" },
    { id: "defense", label: "Défense moyenne", value: Math.round(totalDefense / 100), max: 100, icon: "⬡" },
    { id: "power", label: "Force moyenne", value: Math.round(totalPower / 100), max: 200, icon: "✦" },
    ...(Number.isFinite(battlePoints) ? [{ id: "battle-points", label: "Points Battle", value: battlePoints, max: Math.max(100, battlePoints), icon: "⚔" }] : []),
  ];
  return (
    <div className="player-stats-panel">
      <div className="player-stats-level">
        <LevelBadge level={level} progress={progress} xpIntoLevel={xpIntoLevel} xpForNextLevel={xpForNextLevel} minimal={minimalLevel} />
        {Number.isFinite(coins) && <span className="player-stats-coins"><i aria-hidden="true">◉</i> {coins} pièces</span>}
      </div>
      <div className="player-stats-heading">
        <div><p className="eyebrow">VOTRE COLLECTION EN CHIFFRES</p><span>Moyenne des statistiques par carte possédée</span></div>
        <span className="player-stats-live"><i /> À JOUR</span>
      </div>
      <div className="player-stats-grid">
        {stats.map((stat) => (
          <div className={`player-stat-card stat-${stat.id}`} key={stat.id}>
            <div className="player-stat-topline"><span className="player-stat-icon" aria-hidden="true">{stat.icon}</span><span className="player-stat-caption">{stat.id === "collection" ? "INVENTAIRE" : "MOYENNE"}</span></div>
            <strong>{stat.value.toLocaleString("fr-FR")}</strong>
            <span className="player-stat-label">{stat.label}</span>
            {stat.id !== "battle-points" && <span className="player-stat-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, stat.value / stat.max * 100))}%` }} /></span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ProfilePage({ mode = "showcase", profile, cards, featuredIds, summaryLoadingIds, activeTab, onSetActiveTab, onSaveName, onSaveTheme, onSaveAvatar, onToggleFeatured, onSaveFeatured, onOpenHome, onOpenCollection, onCustomizeShowcase, onOpenCard, onBattleCard, onSellCard, onAuctionCard, coins, saleSelectionMode, selectedSaleIds, onToggleSaleSelection, onToggleSaleMode, onSellSelectedCards, progression }) {
  const [nameDraft, setNameDraft] = useState(profile.displayName);
  const [sortBy, setSortBy] = useState("recent");
  const [showcaseSlot, setShowcaseSlot] = useState(null);
  const [savingShowcase, setSavingShowcase] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => setNameDraft(profile.displayName), [profile.displayName]);
  const featuredCards = featuredIds.map((id) => cards.find((card) => (card.assetId || card.id) === id)).filter(Boolean);
  const visibleCards = sortCollectionCards(cards.filter((card) => activeTab === "all" || getRarity(card.rarity).id === activeTab), sortBy);
  const showcaseCandidates = cards.filter((card) => card.ownershipState === "owned" && card.assetId && !featuredIds.includes(card.assetId));
  const ownedTotals = cards.reduce((acc, card) => ({
    attack: acc.attack + (card.attack || 0),
    defense: acc.defense + (card.defense || 0),
    power: acc.power + (card.power ?? ((card.attack || 0) + (card.defense || 0))),
  }), { attack: 0, defense: 0, power: 0 });
  const ownedCardCount = cards.length;
  if (ownedCardCount) {
    ownedTotals.attack /= ownedCardCount;
    ownedTotals.defense /= ownedCardCount;
    ownedTotals.power /= ownedCardCount;
  }

  async function chooseShowcaseCard(cardId) {
    if (showcaseSlot === null || savingShowcase) return;
    const nextFeaturedIds = [...featuredIds];
    nextFeaturedIds[showcaseSlot] = cardId;
    setSavingShowcase(true);
    try {
      if (await onSaveFeatured(nextFeaturedIds.filter(Boolean))) setShowcaseSlot(null);
    } finally {
      setSavingShowcase(false);
    }
  }

  async function chooseTheme(themeId) {
    setSavingTheme(true);
    try { await onSaveTheme(themeId); } finally { setSavingTheme(false); }
  }

  async function chooseAvatar(avatarId) {
    const nextId = profile.avatarId === avatarId ? "" : avatarId;
    setSavingAvatar(avatarId);
    try { await onSaveAvatar(nextId); } finally { setSavingAvatar(""); }
  }

  function saveName(event) {
    event.preventDefault();
    const displayName = nameDraft.trim().slice(0, 32);
    if (displayName) onSaveName(displayName);
  }

  return (
    <section className={`profile-page${mode === "collection" ? " profile-mode-collection" : " profile-mode-showcase"}`}>
      <div className="profile-hero">
        <AvatarBadge avatarId={profile.avatarId} avatarImage={profile.avatarImage} fallback={profile.displayName} />
        <div className="profile-identity">
          <p className="eyebrow">VOTRE PROFIL DE COLLECTIONNEUR·SE</p>
          <h1>{profile.displayName}</h1>
          <p>{cards.length} cartes collectionnées <span>·</span> {featuredCards.length} en vitrine <span>·</span> {coins} pièces</p>
        </div>
        <form className="profile-name-form" onSubmit={saveName}>
          <label htmlFor="profile-name">Nom affiché</label>
          <div><input id="profile-name" maxLength={32} onChange={(event) => setNameDraft(event.target.value)} value={nameDraft} /><button className="primary-button" type="submit">Enregistrer</button></div>
        </form>
      </div>
      {progression && <PlayerStatsPanel
        level={progression.level}
        progress={progression.progress}
        xpIntoLevel={progression.xpIntoLevel}
        xpForNextLevel={progression.xpForNextLevel}
        cardCount={cards.length}
        totalAttack={ownedTotals.attack}
        totalDefense={ownedTotals.defense}
        totalPower={ownedTotals.power}
        coins={coins}
        battlePoints={progression.battlePoints}
      />}
      <div className="profile-public-note">
        <span aria-hidden="true">◎</span>
        <p><strong>Votre vitrine de collection.</strong> Les échanges et les cartes sont enregistrés sur le serveur local de cette installation.</p>
      </div>
      {mode !== "collection" && <div className="profile-showcase-heading">
        <div><p className="eyebrow">LES QUATRE CARTES À LA UNE</p><h2>Votre vitrine</h2></div>
        {featuredCards.length < 4 && <button className="text-button" onClick={() => setShowcaseSlot(featuredIds.length)} type="button">Ajouter une carte à la vitrine <span aria-hidden="true">＋</span></button>}
      </div>}
      {mode !== "collection" && <div className="showcase-grid">
        {Array.from({ length: 4 }, (_, index) => {
          const card = featuredCards[index];
          return card ? (
            <ArticleCard card={card} featured onToggleFeatured={onToggleFeatured} onOpenCard={onOpenCard} onBattleCard={onBattleCard} summaryLoading={summaryLoadingIds.has(card.id)} key={card.assetId || card.id} />
          ) : (
            <button className="showcase-empty" key={`empty-${index}`} onClick={() => setShowcaseSlot(index)} type="button">
              <span>＋</span><strong>Emplacement {index + 1}</strong><small>Choisir parmi mes cartes</small>
            </button>
          );
        })}
      </div>}
      <div className={`bulk-sale-toolbar${saleSelectionMode ? " bulk-sale-active" : ""}`}>
        <div><p className="eyebrow">GESTION DE COLLECTION</p><strong>{saleSelectionMode ? `${selectedSaleIds.length} carte${selectedSaleIds.length > 1 ? "s" : ""} sélectionnée${selectedSaleIds.length > 1 ? "s" : ""}` : "Vente rapide"}</strong><small>{saleSelectionMode ? "Cliquez sur les cartes marquées « + Sélectionner » pour les choisir. Recliquez pour les retirer. Chaque carte vaut 1 pièce." : "Vendez plusieurs cartes à la fois depuis votre collection."}</small></div>
        {saleSelectionMode && <button className="text-button" disabled={!selectedSaleIds.length} onClick={onSellSelectedCards} type="button">Vendre {selectedSaleIds.length || ""} carte{selectedSaleIds.length > 1 ? "s" : ""} · {selectedSaleIds.length} ◉</button>}
        <button className="bulk-sale-toggle" onClick={onToggleSaleMode} type="button">{saleSelectionMode ? "Terminer la sélection" : "Sélectionner plusieurs cartes"} <span>{saleSelectionMode ? "×" : "＋"}</span></button>
      </div>
      <div className="profile-bottom-row">
        <div><p className="eyebrow">CARTES DE LA VITRINE</p><p>{featuredCards.length} / 4 sélectionnées <span>·</span> Les étoiles indiquent la rareté de chacune.</p></div>
        <button className="text-button" onClick={onOpenCollection} type="button">Voir toute ma collection ↗</button>
      </div>
      {saleSelectionMode && <p className="sale-selection-instruction" role="status"><span aria-hidden="true">✓</span> Mode sélection actif — cliquez sur une carte disponible pour l’ajouter à la vente. Valeur : 1 pièce par carte.</p>}
      <section className={`collection-section profile-collection${saleSelectionMode ? " collection-selection-active" : ""}`} id="profile-collection" aria-label="Votre collection">
        <div className="collection-toolbar">
          <div className="collection-heading-block"><p className="eyebrow">VOTRE MUSÉE PERSONNEL</p><h2><span className="sparkle-text">Ma collection</span> <span>{String(cards.length).padStart(2, "0")}</span></h2></div>
          <button className="primary-button showcase-customize-button" onClick={onCustomizeShowcase} type="button">Personnaliser ma vitrine <span aria-hidden="true">↗</span></button>
          {cards.length > 1 && <CollectionSortControl value={sortBy} onChange={setSortBy} />}
          <div className="collection-filters" role="group" aria-label="Filtrer les cartes par rareté">
            <button className={activeTab === "all" ? "filter-active" : ""} onClick={() => onSetActiveTab("all")} type="button">Toutes</button>
            {RARITIES.map((rarity) => <button className={activeTab === rarity.id ? "filter-active" : ""} key={rarity.id} onClick={() => onSetActiveTab(rarity.id)} type="button">{rarity.label}</button>)}
          </div>
        </div>
        {!cards.length ? (
          <div className="empty-state"><span aria-hidden="true"><BrandMark /></span><h3>Votre collection est prête à commencer.</h3><p>Choisissez un paquet dans l’accueil pour découvrir vos premières cartes Wikipédia.</p><button className="primary-button" onClick={onOpenHome} type="button">Découvrir les paquets <span>↗</span></button></div>
        ) : visibleCards.length ? (
          <div className="card-grid">
            {visibleCards.map((card) => <ArticleCard card={card} featured={featuredIds.includes(card.assetId || card.id)} onOpenCard={onOpenCard} onBattleCard={onBattleCard} onSellCard={onSellCard} onAuctionCard={onAuctionCard} onToggleSaleSelection={saleSelectionMode ? onToggleSaleSelection : null} selectionMode={saleSelectionMode} selectedForSale={selectedSaleIds.includes(card.assetId || card.id)} summaryLoading={summaryLoadingIds.has(card.id)} key={card.assetId || card.id} />)}
          </div>
        ) : <div className="empty-filter">Aucune carte de cette rareté pour le moment.</div>}
      </section>
      {showcaseSlot !== null && <div className="showcase-picker-overlay" role="dialog" aria-modal="true" aria-labelledby="showcase-picker-title">
        <button aria-label="Fermer le choix des cartes" className="showcase-picker-backdrop" onClick={() => setShowcaseSlot(null)} type="button" />
        <section className="showcase-picker-dialog">
          <button aria-label="Fermer" className="showcase-picker-close" disabled={savingShowcase} onClick={() => setShowcaseSlot(null)} type="button">×</button>
          <p className="eyebrow">PERSONNALISATION DE LA VITRINE</p><h2 id="showcase-picker-title">Quelle carte afficher ?</h2>
          <p>Choisissez une carte de votre collection pour l’emplacement {showcaseSlot + 1} sur 4.</p>
          {showcaseCandidates.length ? <div className="showcase-picker-grid">{showcaseCandidates.map((card) => <button className={`showcase-picker-card rarity-${getRarity(card.rarity).id}`} disabled={savingShowcase} key={card.assetId} onClick={() => chooseShowcaseCard(card.assetId)} type="button">
            <span>{card.imageUrl ? <img alt="" loading="lazy" src={card.imageUrl} /> : <BrandMark />}</span><strong>{card.title}</strong><small>{getRarity(card.rarity).label}</small>
          </button>)}</div> : <p className="empty-filter">Toutes vos cartes disponibles sont déjà dans la vitrine.</p>}
          {savingShowcase && <p className="showcase-picker-saving" role="status">Enregistrement de la vitrine…</p>}
        </section>
      </div>}
      <section className="settings-section" aria-labelledby="settings-heading">
        <button aria-controls="settings-panel" aria-expanded={showSettings} className="settings-toggle" onClick={() => setShowSettings((value) => !value)} type="button">
          <svg aria-hidden="true" fill="none" height="17" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24" width="17"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /><path d="M19.4 13a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V19a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 17.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 13a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 6.6a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V1a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H23a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" /></svg>
          <span>Paramètres</span>
        </button>
        {showSettings && (
          <div className="settings-panel" id="settings-panel">
            <div className="theme-picker-heading"><div><p className="eyebrow">PERSONNALISATION</p><h2 id="settings-heading">Thème du site</h2><p>Choisissez une palette. Votre thème sera conservé sur votre compte.</p></div><span className="theme-current"><i style={{ backgroundColor: THEMES.find((theme) => theme.id === profile.theme)?.color || THEMES[0].color }} />{THEMES.find((theme) => theme.id === profile.theme)?.name || THEMES[0].name}</span></div>
            <div className="theme-options" role="group" aria-label="Choisir un thème de couleurs">
              {THEMES.map((theme) => <button aria-pressed={(profile.theme || DEFAULT_THEME_ID) === theme.id} className={`theme-option${(profile.theme || DEFAULT_THEME_ID) === theme.id ? " theme-option-active" : ""}`} disabled={savingTheme} key={theme.id} onClick={() => chooseTheme(theme.id)} style={{ "--swatch": theme.color, "--swatch-deep": theme.deep }} type="button"><span className="theme-preview" aria-hidden="true"><i /><i /><i /></span><span>{theme.name}</span>{(profile.theme || DEFAULT_THEME_ID) === theme.id && <b aria-hidden="true">✓</b>}</button>)}
            </div>
            <div className="theme-picker-heading avatar-picker-heading"><div><p className="eyebrow">PERSONNALISATION</p><h2>Photo de profil</h2><p>Choisissez une icône parmi nos motifs originaux. Cliquez à nouveau pour revenir à l’initiale par défaut.</p></div></div>
            <div className="avatar-options" role="group" aria-label="Choisir une photo de profil">
              {AVATARS.map((avatar) => <button aria-pressed={profile.avatarId === avatar.id} className={`avatar-option${profile.avatarId === avatar.id ? " avatar-option-active" : ""}`} disabled={Boolean(savingAvatar)} key={avatar.id} onClick={() => chooseAvatar(avatar.id)} style={{ "--avatar-color": avatar.color, "--avatar-deep": avatar.deep }} title={avatar.name} type="button"><span className="avatar-option-glyph" aria-hidden="true">{avatar.icon}</span>{profile.avatarId === avatar.id && <b aria-hidden="true">✓</b>}</button>)}
            </div>
          </div>
        )}
      </section>
    </section>
  );
}

function SettingsPage({ profile, onSaveTheme, onSaveAvatar, onSaveCountry }) {
  const [savingTheme, setSavingTheme] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [savingCountry, setSavingCountry] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const themeId = THEMES.some((theme) => theme.id === profile.theme) ? profile.theme : DEFAULT_THEME_ID;

  async function chooseTheme(theme) {
    setSavingTheme(true);
    try {
      await onSaveTheme(theme);
    } finally {
      setSavingTheme(false);
    }
  }

  async function choosePhoto(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setSavingAvatar(true);
    setPhotoError("");
    try {
      await onSaveAvatar(await resizeProfileImage(file));
    } catch (error) {
      setPhotoError(error.message);
    } finally {
      setSavingAvatar(false);
    }
  }

  return (
    <section className="settings-page">
      <header className="settings-page-heading"><p className="eyebrow">VOTRE ESPACE</p><h1>Paramètres</h1><p>Personnalisez les couleurs du site et votre photo de profil.</p></header>
      <section className="settings-panel">
        <div className="theme-picker-heading"><div><p className="eyebrow">PERSONNALISATION</p><h2>Thème du site</h2><p>Votre palette est enregistrée sur votre compte.</p></div><span className="theme-current"><i style={{ backgroundColor: THEMES.find((theme) => theme.id === themeId)?.color || THEMES[0].color }} />{THEMES.find((theme) => theme.id === themeId)?.name || THEMES[0].name}</span></div>
        <div className="theme-options" role="group" aria-label="Choisir un thème de couleurs">
          {THEMES.map((theme) => <button aria-pressed={themeId === theme.id} className={`theme-option${themeId === theme.id ? " theme-option-active" : ""}`} disabled={savingTheme} key={theme.id} onClick={() => chooseTheme(theme.id)} style={{ "--swatch": theme.color, "--swatch-deep": theme.deep }} type="button"><span className="theme-preview" aria-hidden="true"><i /><i /><i /></span><span>{theme.name}</span>{themeId === theme.id && <b aria-hidden="true">✓</b>}</button>)}
        </div>
      </section>
      <section className="settings-panel settings-country-panel">
        <div><p className="eyebrow">VISIBILITÉ ENTRE AMIS</p><h2>Mon pays</h2><p>Choisissez vous-même le drapeau affiché à vos amis dans le classement. Aucun pays n’est déduit de votre adresse IP.</p></div>
        <label htmlFor="settings-country">Pays affiché</label>
        <select disabled={savingCountry} id="settings-country" onChange={(event) => chooseCountry(event.target.value)} value={profile.countryCode || ""}>
          <option value="">Ne pas afficher</option>
          {COUNTRY_OPTIONS.map(({ code, name }) => <option key={code} value={code}>{countryFlag(code)} {name}</option>)}
        </select>
      </section>
      <section className="settings-panel settings-photo-panel">
        <div className="theme-picker-heading"><div><p className="eyebrow">COMPTE</p><h2>Photo de profil</h2><p>Importez une image JPG, PNG ou WebP. Elle sera recadrée et compressée sur votre appareil.</p></div><AvatarBadge avatarId={profile.avatarId} avatarImage={profile.avatarImage} fallback={profile.displayName} /></div>
        <input accept="image/jpeg,image/png,image/webp" className="settings-photo-input" disabled={savingAvatar} id="settings-photo" onChange={choosePhoto} type="file" />
        <label className="primary-button settings-photo-picker" htmlFor="settings-photo">{savingAvatar ? "Enregistrement…" : "Importer une photo"}</label>
        {profile.avatarImage && <button className="text-button" disabled={savingAvatar} onClick={() => onSaveAvatar(null)} type="button">Retirer la photo</button>}
        {photoError && <p className="form-error" role="alert">{photoError}</p>}
      </section>
    </section>
  );
}

function FriendProfilePage({ friend, onBack, onError, onOpenCard }) {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState("recent");
  useEffect(() => {
    let cancelled = false;
    apiRequest(`/friends/${friend.id}/profile`).then(({ profile: result }) => {
      if (!cancelled) setProfile(result);
    }).catch((error) => {
      if (!cancelled) onError(error.message);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [friend.id, onError]);
  if (loading) return <section className="friend-profile-page"><p className="empty-filter" role="status">Chargement du profil de {friend.username}…</p></section>;
  if (!profile) return <section className="friend-profile-page"><button className="text-button" onClick={onBack} type="button">← Retour aux amis</button><p className="empty-filter">Ce profil n’est pas accessible pour le moment.</p></section>;
  const featuredCards = profile.featuredCardIds.map((id) => profile.cards.find((card) => card.assetId === id)).filter(Boolean);
  const sortedCards = sortCollectionCards(profile.cards, sortBy);
  return <section className="profile-page friend-profile-page">
    <button className="text-button friend-profile-back" onClick={onBack} type="button">← Retour aux amis</button>
    <div className="profile-hero friend-profile-hero">
    <AvatarBadge avatarId={profile.avatarId} avatarImage={profile.avatarImage} fallback={profile.displayName || profile.username} />
      <div className="profile-identity"><p className="eyebrow">PROFIL D’UN AMI</p><h1>{profile.displayName}</h1><p>{profile.countryCode && <><span aria-label={countryName(profile.countryCode)} title={countryName(profile.countryCode)}>{countryFlag(profile.countryCode)}</span> </>}@{profile.username} {profile.isOnline && <span className="friend-online-label"><i />En ligne</span>} <span>·</span> {profile.cards.length} carte{profile.cards.length > 1 ? "s" : ""} dans sa collection <span>·</span> {profile.stats.battlePoints} points Battle</p></div>
    </div>
    {profile.level != null && profile.stats && <PlayerStatsPanel
      level={profile.level}
      minimalLevel
      cardCount={profile.stats.cardCount}
      totalAttack={profile.stats.totalAttack}
      totalDefense={profile.stats.totalDefense}
      totalPower={profile.stats.totalPower}
      coins={profile.stats.coins}
      battlePoints={profile.stats.battlePoints}
    />}
    <div className="profile-showcase-heading friend-showcase-heading"><div><p className="eyebrow">SÉLECTIONNÉES PAR {profile.username.toUpperCase()}</p><h2>Sa vitrine</h2></div></div>
    {featuredCards.length ? <div className="showcase-grid friend-showcase-grid">{featuredCards.map((card) => <ArticleCard card={card} featured onOpenCard={onOpenCard} publicView key={card.assetId} />)}</div> : <p className="empty-filter friend-profile-empty">Cet ami n’a pas encore choisi de cartes pour sa vitrine.</p>}
    <section className="collection-section profile-collection friend-card-collection" aria-label={`Collection de ${profile.username}`}>
      <div className="collection-toolbar"><div><p className="eyebrow">COLLECTION VISIBLE ENTRE AMIS</p><h2>Sa collection <span>{String(profile.cards.length).padStart(2, "0")}</span></h2></div>{profile.cards.length > 1 && <CollectionSortControl value={sortBy} onChange={setSortBy} label="Trier la collection de cet ami" />}</div>
      {profile.cards.length ? <div className="card-grid">{sortedCards.map((card) => <ArticleCard card={card} featured={profile.featuredCardIds.includes(card.assetId)} onOpenCard={onOpenCard} publicView key={card.assetId} />)}</div> : <p className="empty-filter friend-profile-empty">La collection de cet ami est vide pour le moment.</p>}
    </section>
  </section>;
}

function Collection({ email, onSignOut }) {
  const [cards, setCards] = useState([]);
  const [collectionSortBy, setCollectionSortBy] = useState("recent");
  const [saleSelectionMode, setSaleSelectionMode] = useState(false);
  const [selectedSaleIds, setSelectedSaleIds] = useState([]);
  const [recentDrops, setRecentDrops] = useState([]);
  const [profile, setProfile] = useState(() => ({ displayName: email.split("@")[0], featuredCardIds: [], theme: DEFAULT_THEME_ID, avatarId: "", avatarImage: "" }));
  const [username, setUsername] = useState("");
  const [coins, setCoins] = useState(0);
  const [progression, setProgression] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [accountLoading, setAccountLoading] = useState(true);
  const [doubleSpeed, setDoubleSpeed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [openingPackType, setOpeningPackType] = useState("");
  const [toast, setToast] = useState(null);
  const [booster, setBooster] = useState(null);
  const [battlePassActive, setBattlePassActive] = useState(false);
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [shopBusyId, setShopBusyId] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [packCards, setPackCards] = useState([]);
  const [rouletteCards, setRouletteCards] = useState([]);
  const rouletteHistoryRef = useRef([]);
  const [reelCards, setReelCards] = useState([]);
  const [reelWinnerIndex, setReelWinnerIndex] = useState(35);
  const [spinId, setSpinId] = useState(0);
  const [packBox, setPackBox] = useState(() => getBox("standard"));
  const [packPhase, setPackPhase] = useState("");
  const [shownCount, setShownCount] = useState(0);
  const [viewedIndex, setViewedIndex] = useState(-1);
  const [activeTab, setActiveTab] = useState("all");
  const [view, setView] = useState("home");
  const viewScrollPositions = useRef(new Map());
  const currentViewRef = useRef(view);
  currentViewRef.current = view;
  const [selectedFriend, setSelectedFriend] = useState(null);
  const [marketAssetId, setMarketAssetId] = useState("");
  const [activePackId, setActivePackId] = useState("");
  const [summaryLoadingIds, setSummaryLoadingIds] = useState(() => new Set());
  const [detailsCard, setDetailsCard] = useState(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const [actionPopups, setActionPopups] = useState([]);
  const [popupBusyIds, setPopupBusyIds] = useState(() => new Set());
  const dismissedPopupIdsRef = useRef(new Set());
  const seenPopupIdsRef = useRef(new Set());
  const seenPopupIdsLoadedForRef = useRef("");
  const presenceErrorRef = useRef(false);
  const phaseTimer = useRef(null);
  const packPreparationRef = useRef(0);
  const loadingSoundStopRef = useRef(null);
  const activeSpinRef = useRef(null);
  const spinIdRef = useRef(0);

  useEffect(() => {
    const themeId = THEMES.some((theme) => theme.id === profile.theme) ? profile.theme : DEFAULT_THEME_ID;
    document.documentElement.setAttribute("data-theme", themeId);
    return () => document.documentElement.removeAttribute("data-theme");
  }, [profile.theme]);
  useEffect(() => {
    const rememberScroll = () => viewScrollPositions.current.set(currentViewRef.current, window.scrollY);
    window.addEventListener("scroll", rememberScroll, { passive: true });
    return () => window.removeEventListener("scroll", rememberScroll);
  }, []);
  useEffect(() => {
    const scrollTop = viewScrollPositions.current.get(view) || 0;
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, scrollTop));
    return () => window.cancelAnimationFrame(frame);
  }, [view]);

  const showToast = useCallback((message, type = "success") => setToast({ id: Date.now(), message, type }), []);
  const handleError = useCallback((message) => showToast(message, "error"), [showToast]);
  const handleNotice = useCallback((message) => showToast(message), [showToast]);
  const setError = (message) => message ? handleError(message) : setToast(null);
  const setNotice = (message) => message ? handleNotice(message) : setToast(null);
  useEffect(() => {
    if (!toast) return undefined;
    const timeout = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [toast]);
  useEffect(() => {
    try {
      setDoubleSpeed(window.localStorage.getItem(`${SPIN_SPEED_PREFERENCE_KEY}:${email.toLowerCase()}`) === "true");
    } catch {
      setError("La préférence de vitesse n’a pas pu être lue depuis le stockage local du navigateur.");
    }
    seenPopupIdsRef.current = loadSeenPopupIds(email);
    seenPopupIdsLoadedForRef.current = email;
  }, [email]);
  const refreshAccount = useCallback(async () => {
    const result = await apiRequest("/auth/me");
    setCards(result.cards.map(enrichCard));
    setProfile(result.user.profile);
    setUsername(result.user.username);
    setCoins(result.user.coins);
    setProgression(result.user.progression || null);
    setUnreadCount(result.unreadCount);
    setBooster(result.user.booster);
    setBattlePassActive(!!result.user.battlePassActive);
    return result;
  }, []);

  const registerActionPopups = useCallback((notifications) => {
    const fresh = notifications.filter((notification) => notification.unread
      && ACTIONABLE_NOTIFICATION_KINDS.has(notification.kind)
      && notification.actionValid !== false
      && !dismissedPopupIdsRef.current.has(notification.id)
      && !seenPopupIdsRef.current.has(notification.id));
    if (!fresh.length) return;
    setActionPopups((current) => {
      const existingIds = new Set(current.map((item) => item.id));
      const additions = fresh.filter((notification) => !existingIds.has(notification.id));
      if (!additions.length) return current;
      additions.forEach((notification) => seenPopupIdsRef.current.add(notification.id));
      saveSeenPopupIds(seenPopupIdsLoadedForRef.current, seenPopupIdsRef.current);
      return [...current, ...additions].slice(-4);
    });
  }, []);

  const dismissActionPopup = useCallback((notificationId) => {
    dismissedPopupIdsRef.current.add(notificationId);
    setActionPopups((current) => current.filter((item) => item.id !== notificationId));
  }, []);

  const toggleNotificationPanel = useCallback(() => {
    if (notificationPanelOpen) {
      setNotificationPanelOpen(false);
      return;
    }
    setNotificationPanelOpen(true);
  }, [notificationPanelOpen]);

  async function respondToActionPopup(notification, accept) {
    setPopupBusyIds((current) => new Set(current).add(notification.id));
    try {
      if (notification.kind === "friend_request") {
        await apiRequest(`/friends/requests/${notification.data.requestId}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} });
      } else if (notification.kind === "trade_offer") {
        await apiRequest(`/trades/${notification.data.tradeId}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} });
      } else if (notification.kind === "battle_invite") {
        await apiRequest(`/battles/${notification.data.battleId}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} });
      } else if (notification.kind === "risk_duel_invite") {
        await apiRequest(`/risk-duels/${notification.data.riskDuelId}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} });
      } else if (notification.kind === "risk_duo_invite") {
        await apiRequest(`/risk-duos/${notification.data.riskDuoId}/${accept ? "accept" : "decline"}`, { method: "POST", body: {} });
      }
      await apiRequest(`/notifications/${notification.id}/read`, { method: "POST", body: {} }).catch(() => {});
      dismissedPopupIdsRef.current.add(notification.id);
      setActionPopups((current) => current.filter((item) => item.id !== notification.id));
      await refreshAccount();
      if (accept && notification.kind === "trade_offer") goTo("trades");
      else if (accept && notification.kind === "battle_invite") goTo("battle");
      else if (accept && notification.kind === "risk_duel_invite") goTo("risk-duel");
      else if (accept && notification.kind === "risk_duo_invite") goTo("risk-duel");
      setNotice(accept ? "Invitation acceptée." : "Invitation refusée.");
    } catch (error) {
      setError(error.message);
    } finally {
      setPopupBusyIds((current) => {
        const next = new Set(current);
        next.delete(notification.id);
        return next;
      });
    }
  }

  useEffect(() => {
    let cancelled = false;
    apiRequest("/auth/me").then((result) => {
      if (cancelled) return;
      setCards(result.cards.map(enrichCard));
      setProfile(result.user.profile);
      setUsername(result.user.username);
      setCoins(result.user.coins);
      setProgression(result.user.progression || null);
      setUnreadCount(result.unreadCount);
      setBooster(result.user.booster);
      setBattlePassActive(!!result.user.battlePassActive);
    }).catch((loadError) => {
      if (!cancelled) {
        setError(loadError.message);
        if (loadError.status === 401) onSignOut();
      }
    }).finally(() => { if (!cancelled) setAccountLoading(false); });
    return () => { cancelled = true; };
  }, [onSignOut]);
  useEffect(() => {
    if (accountLoading) return undefined;
    let cancelled = false;
    let sending = false;
    const updatePresence = async () => {
      if (cancelled || sending || document.visibilityState !== "visible") return;
      sending = true;
      try {
        await apiRequest("/presence", { method: "POST", body: {} });
        presenceErrorRef.current = false;
      } catch (error) {
        if (!cancelled && !presenceErrorRef.current) {
          handleError(`Votre présence en ligne n’a pas pu être actualisée : ${error.message}`);
          presenceErrorRef.current = true;
        }
      } finally {
        sending = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") updatePresence();
    };
    updatePresence();
    const interval = window.setInterval(updatePresence, 20_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [accountLoading, email, handleError]);
  useEffect(() => {
    let cancelled = false;
    apiRequest("/notifications").then(({ notifications }) => {
      if (!cancelled) registerActionPopups(notifications);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [registerActionPopups]);
  useEffect(() => {
    let cancelled = false;
    apiRequest("/shop/catalog").then((result) => {
      if (!cancelled) setStripeConfigured(!!result.stripeConfigured);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function applyVerifiedPurchase(result) {
      if (cancelled) return;
      setCoins(result.user.coins);
      setBattlePassActive(!!result.user.battlePassActive);
      setBooster(result.user.booster);
      setNotice(result.kind === "battlepass"
        ? "Pass de combat activé : paquets plus rapides, réserve doublée, deux fois plus de cartes par tirage !"
        : `Achat confirmé : +${result.coinsAwarded.toLocaleString("fr-FR")} pièces !`);
    }
    async function reconcileShop() {
      const params = new URLSearchParams(window.location.search);
      const shopStatus = params.get("shop");
      const sessionId = params.get("session_id");
      if (shopStatus === "success" && sessionId) {
        try {
          await applyVerifiedPurchase(await apiRequest(`/shop/verify?session_id=${encodeURIComponent(sessionId)}`));
        } catch (error) {
          if (!cancelled) setError(`Paiement non confirmé pour l’instant : ${error.message}`);
        }
        window.history.replaceState(null, "", window.location.pathname);
        return;
      }
      if (shopStatus === "cancel") {
        if (!cancelled) setNotice("Achat annulé.");
        window.history.replaceState(null, "", window.location.pathname);
        return;
      }
      // Best-effort reconciliation: credit any purchase that was paid on Stripe but whose
      // confirmation page never reloaded (e.g. the browser was closed before the redirect back).
      try {
        const { pending } = await apiRequest("/shop/pending");
        for (const purchase of pending) {
          if (cancelled) break;
          try {
            const result = await apiRequest(`/shop/verify?session_id=${encodeURIComponent(purchase.sessionId)}`);
            if (!result.alreadyProcessed) await applyVerifiedPurchase(result);
          } catch {
            // Not confirmed yet (or Stripe unreachable) — leave pending, retried on next load.
          }
        }
      } catch {
        // Ignore: this is a background convenience check, not a blocking requirement.
      }
    }
    reconcileShop();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => () => {
    packPreparationRef.current += 1;
    window.clearTimeout(phaseTimer.current);
    loadingSoundStopRef.current?.();
  }, []);
  useEffect(() => {
    function recharge(state) {
      if (!state || state.charges >= state.maxCharges || !state.nextChargeAt) return state;
      const rechargeMs = state.rechargeMs || 10 * 60 * 1000;
      const now = Date.now();
      if (now < state.nextChargeAt) return state;
      const gained = Math.max(1, Math.floor((now - state.nextChargeAt) / rechargeMs) + 1);
      const charges = Math.min(state.maxCharges, state.charges + gained);
      const nextChargeAt = charges < state.maxCharges ? state.nextChargeAt + gained * rechargeMs : null;
      return { ...state, charges, nextChargeAt };
    }
    const interval = window.setInterval(() => {
      setNowTick(Date.now());
      setBooster((current) => {
        if (!current) return current;
        const next = {};
        let changed = false;
        for (const packType of PACK_TYPE_IDS) {
          next[packType] = recharge(current[packType]);
          if (next[packType] !== current[packType]) changed = true;
        }
        return changed ? next : current;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      apiRequest("/notifications").then(({ notifications }) => {
        if (!cancelled) {
          setUnreadCount(notifications.filter((notification) => notification.unread).length);
          registerActionPopups(notifications);
        }
      }).catch((notificationError) => {
        if (!cancelled) setError(notificationError.message);
      });
      apiRequest("/booster/state").then(({ booster: freshBooster }) => {
        if (!cancelled) setBooster(freshBooster);
      }).catch(() => {});
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const refreshDrops = () => {
      if (cancelled || document.visibilityState !== "visible" || refreshDrops.inFlight) return;
      refreshDrops.inFlight = true;
      apiRequest("/activity/drops").then(({ drops }) => {
        if (cancelled) return;
        setRecentDrops((current) => mergeLiveDrops(current, drops));
      }).catch((error) => {
        if (!cancelled) setError(error.message);
      }).finally(() => {
        refreshDrops.inFlight = false;
      });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshDrops();
    };
    refreshDrops();
    const interval = window.setInterval(refreshDrops, 10000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const missing = cards.filter((card) => card.articleUrl && (card.extract || "").trim().length < 220 && !card.extractError && !summaryLoadingIds.has(card.id)).slice(0, 6);
    if (!missing.length) return undefined;
    const missingIds = new Set(missing.map((card) => card.id));
    setSummaryLoadingIds((current) => new Set([...current, ...missingIds]));
    Promise.all(missing.map(async (card) => ({
      id: card.id,
      ...(await getArticleSummary(card.title, card.articleUrl)),
    }))).then((summaries) => {
      if (cancelled) return;
      setCards((current) => current.map((card) => {
        const summary = summaries.find((item) => item.id === card.id);
        return summary ? { ...card, extract: summary.extract, extractError: summary.extractError } : card;
      }));
      setSummaryLoadingIds((current) => new Set([...current].filter((id) => !missingIds.has(id))));
    }).catch((summaryError) => {
      if (!cancelled) {
        setSummaryLoadingIds((current) => new Set([...current].filter((id) => !missingIds.has(id))));
        setCards((current) => current.map((card) => missingIds.has(card.id) ? { ...card, extractError: true } : card));
        setError(summaryError instanceof Error ? summaryError.message : "Impossible de compléter les résumés de Wikipédia.");
      }
    });
    return () => { cancelled = true; };
  }, [cards, summaryLoadingIds]);
  useEffect(() => {
    if (!packPhase) return undefined;
    function handleEscape(event) {
      if (event.key === "Escape" && packPhase === "complete") closePack();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [packPhase]);

  function closePack({ deleteDraft = true } = {}) {
    packPreparationRef.current += 1;
    loadingSoundStopRef.current?.();
    loadingSoundStopRef.current = null;
    window.clearTimeout(phaseTimer.current);
    activeSpinRef.current = null;
    setLoading(false);
    setOpeningPackType("");
    if (deleteDraft && activePackId) {
      apiRequest(`/packs/${activePackId}`, { method: "DELETE" }).catch((closeError) => {
        setError(`Le tirage a été fermé, mais son brouillon serveur n’a pas pu être supprimé : ${closeError.message}`);
      });
      setActivePackId("");
    }
    setPackPhase("");
    setPackCards([]);
    setRouletteCards([]);
    setReelCards([]);
    setShownCount(0);
    setViewedIndex(-1);
  }

  function requestClosePack() {
    if (packPhase !== "complete" && packPhase !== "sealed") {
      const confirmed = window.confirm(
        "Êtes-vous sûr·e de vouloir quitter le tirage ? Le paquet a déjà été ouvert : vos cartes non récupérées ne seront pas sauvegardées. Vous devez terminer le tirage pour les ajouter à votre collection."
      );
      if (!confirmed) return;
    }
    closePack();
  }

  async function preparePack(packType = "classic") {
    if (!PACK_TYPES[packType]) return;
    if (booster && booster[packType] && booster[packType].charges < 1) {
      setError("Aucun paquet disponible pour le moment. Patientez le temps de la recharge.");
      return;
    }
    let openedPackId = "";
    const preparationId = ++packPreparationRef.current;
    loadingSoundStopRef.current?.();
    const stopLoadingSound = startLoadingSound();
    loadingSoundStopRef.current = stopLoadingSound;
    const selectedBox = {
      ...getBox(PACK_TYPES[packType].boxId),
      name: PACK_TYPES[packType].label,
      label: PACK_TYPES[packType].label,
    };
    setLoading(true);
    setOpeningPackType(packType);
    setToast(null);
    setPackBox(selectedBox);
    setPackCards([]);
    setRouletteCards([]);
    setReelCards([]);
    setPackPhase("opening");
    try {
      const opened = await apiRequest("/packs/open", { method: "POST", body: { type: packType } });
      openedPackId = opened.packId;
      if (preparationId !== packPreparationRef.current) {
        apiRequest(`/packs/${openedPackId}`, { method: "DELETE" }).catch(() => {});
        return;
      }
      setActivePackId(opened.packId);
      if (opened.booster) setBooster(opened.booster);
      let fresh = opened.cards.map(enrichCard);
      if (!fresh.length) throw new Error("Wikipédia n’a proposé aucun nouvel article. Réessayez dans un instant.");

      let cachedDiscoveries = [];
      try {
        const cached = JSON.parse(window.localStorage.getItem(`wiki-wonders.roulette-cards.v1:${email.toLowerCase()}`) || "[]");
        if (Array.isArray(cached)) {
          cachedDiscoveries = cached.filter((card) => card
            && typeof card.id === "string"
            && typeof card.title === "string"
            && typeof card.articleUrl === "string"
            && typeof card.extract === "string");
        }
        const savedHistory = JSON.parse(window.localStorage.getItem(`${ROULETTE_HISTORY_KEY}:${email.toLowerCase()}`) || "[]");
        if (Array.isArray(savedHistory)) {
          rouletteHistoryRef.current = savedHistory.filter((id) => typeof id === "string").slice(-60);
        }
      } catch {
        cachedDiscoveries = [];
        rouletteHistoryRef.current = [];
      }
      if (preparationId !== packPreparationRef.current) return;
      const basePool = [...new Map([
        ...cards.filter((card) => card.extract || card.extractError),
        ...cachedDiscoveries,
        ...fresh,
      ].map((card) => [card.id || card.assetId, card])).values()];
      setRouletteCards(basePool);
      setPackCards(fresh);
      setShownCount(0);
      setViewedIndex(-1);
      startSpin(0, fresh, basePool);

      discoverArticles(18).then((discoveries) => {
        if (preparationId !== packPreparationRef.current) return;
        const ownedArticleUrls = new Set(cards.map((card) => card.articleUrl).filter(Boolean));
        const ownedArticleTitles = new Set(cards.map((card) => card.title));
        const collectibleIds = new Set(fresh.map((card) => card.id));
        const rouletteDiscoveries = discoveries
          .filter((card) => !ownedArticleUrls.has(card.articleUrl)
            && !ownedArticleTitles.has(card.title)
            && !collectibleIds.has(card.id))
          .map((card) => enrichCard({ ...card, rarity: rollBoxRarity(selectedBox).id }));
        const refreshedPool = [...new Map([
          ...cards.filter((card) => card.extract || card.extractError),
          ...cachedDiscoveries,
          ...rouletteDiscoveries,
          ...fresh,
        ].map((card) => [card.id || card.assetId, card])).values()];
        setRouletteCards(refreshedPool);
        try {
          window.localStorage.setItem(
            `wiki-wonders.roulette-cards.v1:${email.toLowerCase()}`,
            JSON.stringify(rouletteDiscoveries.slice(0, 30)),
          );
        } catch {
          handleNotice("Les nouveaux articles ont été chargés, mais n’ont pas pu être mémorisés sur cet appareil.");
        }
      }).catch((discoveryError) => {
        handleNotice(`La roulette utilise les articles déjà disponibles : ${discoveryError.message}`);
      });
    } catch (requestError) {
      if (preparationId !== packPreparationRef.current) return;
      setPackPhase("");
      if (openedPackId) {
        apiRequest(`/packs/${openedPackId}`, { method: "DELETE" }).catch((cleanupError) => {
          setError(`Impossible de préparer le paquet : ${requestError.message}. Le brouillon serveur n’a pas pu être supprimé : ${cleanupError.message}`);
        });
        setActivePackId("");
      }
      if (requestError instanceof Error && requestError.status === 409) {
        apiRequest("/booster/state").then(({ booster: freshBooster }) => setBooster(freshBooster)).catch(() => {});
      }
      setError(requestError?.status === 429
        ? "Vous ouvrez les paquets trop vite. Patientez quelques secondes avant de relancer un tirage."
        : requestError?.status === 503
          ? "Le catalogue de cartes est temporairement sollicité. Patientez quelques secondes, puis réessayez."
          : requestError instanceof TypeError
            ? "Le catalogue de cartes est momentanément inaccessible. Vérifiez votre connexion puis réessayez."
            : requestError instanceof Error
              ? requestError.message
              : "Le catalogue de cartes est momentanément inaccessible. Vérifiez votre connexion puis réessayez.");
    } finally {
      if (loadingSoundStopRef.current === stopLoadingSound) {
        stopLoadingSound();
        loadingSoundStopRef.current = null;
      }
      if (preparationId === packPreparationRef.current) {
        setLoading(false);
        setOpeningPackType("");
      }
    }
  }

  function startSpin(index, cardsToSpin = packCards, roulettePool = rouletteCards) {
    if (activeSpinRef.current || index !== shownCount) return;
    const winner = cardsToSpin[index];
    if (!winner) return;
    const nextSpinId = spinIdRef.current + 1;
    spinIdRef.current = nextSpinId;
    activeSpinRef.current = { id: nextSpinId, cardIndex: index };
    const recentHistory = rouletteHistoryRef.current;
    const reel = makeRoulette(roulettePool, winner, recentHistory);
    const shownDecoyIds = [...new Set(reel.sequence
      .filter((card) => card && card !== winner && (card.id || card.assetId) !== (winner.id || winner.assetId))
      .map((card) => card.id || card.assetId)
      .filter(Boolean))];
    rouletteHistoryRef.current = [...new Set([...recentHistory, ...shownDecoyIds])].slice(-60);
    try {
      window.localStorage.setItem(`${ROULETTE_HISTORY_KEY}:${email.toLowerCase()}`, JSON.stringify(rouletteHistoryRef.current));
    } catch {
      setError("La variété des cartes défilantes ne peut pas être mémorisée sur cet appareil.");
    }
    setReelCards(reel.sequence);
    setReelWinnerIndex(reel.winnerIndex);
    setSpinId(nextSpinId);
    setPackPhase("rolling");
  }

  function toggleDoubleSpeed() {
    const nextSpeed = !doubleSpeed;
    try {
      window.localStorage.setItem(`${SPIN_SPEED_PREFERENCE_KEY}:${email.toLowerCase()}`, String(nextSpeed));
      setDoubleSpeed(nextSpeed);
    } catch {
      setError("La préférence de vitesse n’a pas pu être enregistrée dans le stockage local du navigateur.");
    }
  }

  function openBox() {
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    playBoxOpenSound();
    setPackPhase("opening");
    phaseTimer.current = window.setTimeout(() => startSpin(0), prefersReducedMotion ? 80 : 4600);
  }

  function skipDraw() {
    if (packPhase !== "opening" && packPhase !== "rolling") return;
    const cardIndex = packPhase === "rolling" ? activeSpinRef.current?.cardIndex ?? shownCount : shownCount;
    const winner = packCards[cardIndex];
    if (!winner) return;
    window.clearTimeout(phaseTimer.current);
    activeSpinRef.current = null;
    setPackPhase("skipping");
    phaseTimer.current = window.setTimeout(() => {
      setShownCount(cardIndex + 1);
      setViewedIndex(cardIndex);
      setPackPhase("revealed");
      setRecentDrops((current) => mergeLiveDrops([
        ...current,
        createPlayerDrop(winner, email.split("@")[0].slice(0, 18) || "Vous"),
      ], []));
      playCardRevealSound(winner.rarity);
    }, 500);
  }

  function spinCard() {
    if (shownCount < packCards.length) startSpin(shownCount);
  }

  const finishSpin = useCallback(() => {
    const activeSpin = activeSpinRef.current;
    if (!activeSpin || activeSpin.cardIndex !== shownCount) return;
    const winner = packCards[activeSpin.cardIndex];
    if (!winner) return;
    activeSpinRef.current = null;
    setShownCount(activeSpin.cardIndex + 1);
    setViewedIndex(activeSpin.cardIndex);
    setPackPhase("revealed");
    setRecentDrops((current) => mergeLiveDrops([
      ...current,
      createPlayerDrop(winner, email.split("@")[0].slice(0, 18) || "Vous"),
    ], []));
    playCardRevealSound(winner.rarity);
  }, [email, packCards, shownCount]);

  async function collectPack() {
    if (!activePackId) {
      setError("Ce tirage n’est plus lié au serveur. Fermez-le puis ouvrez un nouveau paquet.");
      return;
    }
    try {
      const result = await apiRequest(`/packs/${activePackId}/collect`, { method: "POST" });
      setActivePackId("");
      setCards(result.cards.map(enrichCard));
      closePack({ deleteDraft: false });
      try {
        await refreshAccount();
        const collectedCount = result.collectedCount ?? packCards.length;
        showToast(`${collectedCount} carte${collectedCount > 1 ? "s" : ""} ajoutée${collectedCount > 1 ? "s" : ""} à votre collection.`);
      } catch (refreshError) {
        handleError(`Cartes ajoutées, mais la collection n’a pas pu être actualisée : ${refreshError.message}`);
      }
    } catch (collectError) {
      setError(collectError.message);
    }
  }

  function selectRevealedCard(index) {
    if (index < 0 || index >= shownCount) return;
    setViewedIndex(index);
  }

  function showNextCard() {
    spinCard();
  }

  function showPreviousCard() {
    selectRevealedCard(viewedIndex - 1);
  }

  function openDetails(card) { setDetailsCard(card); }
  const closeDetails = useCallback(() => setDetailsCard(null), []);

  const featuredIds = profile.featuredCardIds.filter((id) => cards.some((card) => (card.assetId || card.id) === id)).slice(0, 4);
  async function toggleFeatured(id) {
    let nextFeaturedIds = featuredIds;
    if (featuredIds.includes(id)) {
      nextFeaturedIds = featuredIds.filter((cardId) => cardId !== id);
    } else if (featuredIds.length < 4) {
      nextFeaturedIds = [...featuredIds, id];
    } else {
      setNotice("Votre vitrine est complète. Retirez une carte avant d’en ajouter une nouvelle.");
      return;
    }
    return saveFeatured(nextFeaturedIds);
  }

  async function saveFeatured(featuredCardIds) {
    try {
      const result = await apiRequest("/profile", {
        method: "POST",
        body: { featuredCardIds },
      });
      setProfile(result.profile);
      return true;
    } catch (profileError) {
      handleError(profileError.message);
      return false;
    }
  }

  async function saveDisplayName(displayName) {
    try {
      const result = await apiRequest("/profile", { method: "POST", body: { displayName } });
      setProfile(result.profile);
    } catch (profileError) {
      setError(profileError.message);
    }
  }

  async function buyCoinPack(packId) {
    if (shopBusyId) return;
    setShopBusyId(packId);
    try {
      const { url } = await apiRequest("/shop/checkout", { method: "POST", body: { kind: "coins", itemId: packId } });
      window.location.href = url;
    } catch (checkoutError) {
      setError(checkoutError.message);
      setShopBusyId("");
    }
  }

  async function buyBattlePass() {
    if (shopBusyId || battlePassActive) return;
    setShopBusyId(BATTLE_PASS.id);
    try {
      const { url } = await apiRequest("/shop/checkout", { method: "POST", body: { kind: "battlepass", itemId: BATTLE_PASS.id } });
      window.location.href = url;
    } catch (checkoutError) {
      setError(checkoutError.message);
      setShopBusyId("");
    }
  }

  function goToShop() {
    goTo("home");
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      document.getElementById("premium-shop")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  async function saveTheme(theme) {
    try {
      const result = await apiRequest("/profile", { method: "POST", body: { theme } });
      setProfile(result.profile);
      handleNotice(`Thème « ${THEMES.find((item) => item.id === theme)?.name || theme} » appliqué et enregistré.`);
    } catch (profileError) {
      handleError(profileError.message);
    }
  }

  async function saveCountry(countryCode) {
    try {
      const result = await apiRequest("/profile", { method: "POST", body: { countryCode } });
      setProfile(result.profile);
      handleNotice(countryCode ? "Votre pays est enregistré et sera visible par vos amis." : "L’affichage de votre pays a été désactivé.");
    } catch (profileError) {
      handleError(profileError.message);
    }
  }

  async function saveAvatar(avatarId) {
    try {
      const result = await apiRequest("/profile", { method: "POST", body: { avatarImage: avatarId || null } });
      setProfile(result.profile);
      handleNotice(avatarId ? "Photo de profil enregistrée." : "Photo de profil retirée.");
    } catch (profileError) {
      handleError(profileError.message);
    }
  }

  async function sellCard(card) {
    if (!window.confirm(`Vendre « ${card.title} » contre 1 pièce ? Cette action est définitive.`)) return;
    try {
      await apiRequest(`/cards/${card.assetId}/sell`, { method: "POST" });
      await refreshAccount();
      setNotice(`« ${card.title} » a été vendu. Une pièce a été ajoutée à votre solde.`);
    } catch (sellError) {
      setError(sellError.message);
    }
  }

  function auctionCard(card) {
    setMarketAssetId(card.assetId);
    goTo("market");
  }

  function battleWithCard() {
    goTo("battle");
  }

  function openFriendProfile(friend) {
    setSelectedFriend(friend);
    goTo("friend-profile");
  }

  function openSettings() {
    goTo("settings");
  }

  function goTo(nextView) {
    viewScrollPositions.current.set(view, window.scrollY);
    setMobileMoreOpen(false);
    setNotificationPanelOpen(false);
    setView(nextView);
  }

  function toggleSaleSelection(assetId) {
    setSelectedSaleIds((current) => current.includes(assetId)
      ? current.filter((id) => id !== assetId)
      : current.length < 100 ? [...current, assetId] : current);
  }

  function toggleSaleMode() {
    setSelectedSaleIds([]);
    setSaleSelectionMode((current) => !current);
  }

  async function sellSelectedCards() {
    const sellableIds = selectedSaleIds.filter((id) => cards.some((card) => card.assetId === id && card.ownershipState === "owned"));
    if (!sellableIds.length) {
      setError("Sélectionnez au moins une carte disponible.");
      return;
    }
    if (!window.confirm(`Vendre ${sellableIds.length} carte${sellableIds.length > 1 ? "s" : ""} sélectionnée${sellableIds.length > 1 ? "s" : ""} contre ${sellableIds.length} pièce${sellableIds.length > 1 ? "s" : ""} ? Cette action est définitive.`)) return;
    try {
      const result = await apiRequest("/cards/sell", { method: "POST", body: { assetIds: sellableIds } });
      setSelectedSaleIds([]);
      setSaleSelectionMode(false);
      await refreshAccount();
      setNotice(`${result.soldCount} carte${result.soldCount > 1 ? "s" : ""} vendue${result.soldCount > 1 ? "s" : ""} : +${result.soldCount} pièce${result.soldCount > 1 ? "s" : ""}.`);
    } catch (sellError) {
      setError(sellError.message);
    }
  }

  return (
    <div className={`collection-page${packPhase ? " pack-is-active" : ""}${detailsCard ? " card-detail-active" : ""}`} data-theme={THEMES.some((theme) => theme.id === profile.theme) ? profile.theme : DEFAULT_THEME_ID}>
      <header className="site-header">
        <a className="wordmark" href="#" aria-label="Wiki Wonders accueil"><span className="wordmark-icon" aria-hidden="true" /><span>Wiki Wonders</span></a>
        <LiveDropFeed drops={recentDrops} />
        <div className="account-menu"><span className="account-email">{username || email}</span>{progression && <LevelBadge compact level={progression.level} progress={progression.progress} xpIntoLevel={progression.xpIntoLevel} xpForNextLevel={progression.xpForNextLevel} />}<span className="wallet-badge"><i aria-hidden="true">◉</i>{coins}<button aria-label="Ouvrir la boutique" className="wallet-shop-button" onClick={goToShop} title="Boutique" type="button">+</button></span><button aria-label={`Notifications${unreadCount ? `, ${unreadCount} non lue${unreadCount > 1 ? "s" : ""}` : ""}`} aria-controls="notification-popover" aria-expanded={notificationPanelOpen} className={`notification-icon-button${notificationPanelOpen ? " notification-icon-active" : ""}`} onClick={toggleNotificationPanel} title="Notifications" type="button"><NavIcon name="bell" />{unreadCount > 0 && <span className="notification-icon-count">{unreadCount > 99 ? "99+" : unreadCount}</span>}</button>
          <button className="signout-button" onClick={onSignOut} type="button">Déconnexion <span>↗</span></button></div>
      </header>
      {notificationPanelOpen && <>
        <button aria-label="Fermer les notifications" className="notification-popover-backdrop" onClick={() => setNotificationPanelOpen(false)} type="button" />
        <div id="notification-popover">
          <NotificationsPage compact onClose={() => setNotificationPanelOpen(false)} onError={handleError} onNotice={handleNotice} onAccountRefresh={refreshAccount} onNavigate={goTo} onMarkAllRead={() => setActionPopups([])} />
        </div>
      </>}
      {toast && <div className={`app-toast app-toast-${toast.type}`} role={toast.type === "error" ? "alert" : "status"} key={toast.id}><span className="app-toast-mark" aria-hidden="true">{toast.type === "error" ? "!" : "✓"}</span><p>{toast.message}</p><button aria-label="Fermer la notification" onClick={() => setToast(null)} type="button">×</button><i className="app-toast-progress" aria-hidden="true" /></div>}
      {actionPopups.length > 0 && <div className="action-popup-stack" aria-live="polite">
        {actionPopups.map((notification) => <article className="action-popup-card" key={notification.id}>
          <div className="action-popup-head">
            <span className="action-popup-eyebrow">{notification.kind === "friend_request" ? "INVITATION D’AMI" : notification.kind === "trade_offer" ? "PROPOSITION D’ÉCHANGE" : notification.kind === "risk_duo_invite" ? "DUEL DU RISQUE 2V2" : notification.kind === "risk_duel_invite" ? "DUEL DU RISQUE" : "DÉFI EN DUEL"}</span>
            <button aria-label="Fermer" className="action-popup-close" onClick={() => dismissActionPopup(notification.id)} type="button">×</button>
          </div>
          <p>{notification.message}</p>
          <div className="action-popup-actions">
            <button className="action-popup-accept" disabled={popupBusyIds.has(notification.id)} onClick={() => respondToActionPopup(notification, true)} type="button">✓ Accepter</button>
            <button className="action-popup-decline" disabled={popupBusyIds.has(notification.id)} onClick={() => respondToActionPopup(notification, false)} type="button">✕ Refuser</button>
          </div>
        </article>)}
      </div>}
      <div className="app-body">
        <nav className="side-nav" aria-label="Navigation principale">
          <div className="side-nav-primary">
            <button aria-current={view === "home" ? "page" : undefined} className={view === "home" ? "nav-active" : ""} onClick={() => goTo("home")} type="button"><NavIcon name="packs" /><span>Accueil</span></button>
            <button aria-current={view === "collection" ? "page" : undefined} className={view === "collection" ? "nav-active" : ""} onClick={() => goTo("collection")} type="button"><NavIcon name="collection" /><span>Collection</span></button>
            <button aria-current={view === "market" ? "page" : undefined} className={view === "market" ? "nav-active" : ""} onClick={() => { setMarketAssetId(""); goTo("market"); }} type="button"><NavIcon name="market" /><span>Marché</span></button>
            <button aria-current={view === "guild" ? "page" : undefined} className={view === "guild" ? "nav-active" : ""} onClick={() => goTo("guild")} type="button"><NavIcon name="guild" /><span>Guilde</span></button>
            <button aria-current={view === "trades" ? "page" : undefined} className={view === "trades" ? "nav-active" : ""} onClick={() => goTo("trades")} type="button"><NavIcon name="trades" /><span>Échanges</span></button>
            <button aria-current={view === "battle" ? "page" : undefined} className={view === "battle" ? "nav-active" : ""} onClick={() => goTo("battle")} type="button"><NavIcon name="battle" /><span>Battle</span></button>
            <button aria-current={view === "risk-duel" ? "page" : undefined} className={view === "risk-duel" ? "nav-active" : ""} onClick={() => goTo("risk-duel")} type="button"><NavIcon name="dice" /><span>Duel du risque</span></button>
          </div>
          <div className="side-nav-icons" role="group" aria-label="Raccourcis">
            {progression && <div className="side-nav-level"><LevelBadge compact level={progression.level} progress={progression.progress} xpIntoLevel={progression.xpIntoLevel} xpForNextLevel={progression.xpForNextLevel} /></div>}
            <button aria-current={view === "profile" ? "page" : undefined} aria-label="Vitrine" className={view === "profile" ? "nav-active" : ""} onClick={() => goTo("profile")} title="Vitrine" type="button"><NavIcon name="profile" /></button>
            <button aria-current={view === "friends" ? "page" : undefined} aria-label="Amis" className={view === "friends" ? "nav-active" : ""} onClick={() => goTo("friends")} title="Amis" type="button"><NavIcon name="friends" /></button>
            <button aria-current={view === "settings" ? "page" : undefined} aria-label="Paramètres" className={view === "settings" ? "nav-active" : ""} onClick={openSettings} title="Paramètres" type="button"><NavIcon name="gear" /></button>
          </div>
        </nav>
        <main className="collection-main">
        {accountLoading ? <div className="empty-filter" role="status">Chargement de votre compte et de votre collection…</div> : view === "settings" ? (
          <SettingsPage profile={profile} onSaveTheme={saveTheme} onSaveAvatar={saveAvatar} onSaveCountry={saveCountry} />
        ) : view === "profile" || view === "collection" ? (
          <ProfilePage
            mode={view === "collection" ? "collection" : "showcase"}
            profile={profile}
            cards={cards}
            featuredIds={featuredIds}
            summaryLoadingIds={summaryLoadingIds}
            activeTab={activeTab}
            onSetActiveTab={setActiveTab}
            onSaveName={saveDisplayName}
            onSaveTheme={saveTheme}
            onSaveAvatar={saveAvatar}
            onToggleFeatured={toggleFeatured}
            onSaveFeatured={saveFeatured}
            onSellCard={sellCard}
            onAuctionCard={auctionCard}
            coins={coins}
            saleSelectionMode={saleSelectionMode}
            selectedSaleIds={selectedSaleIds}
            onToggleSaleSelection={toggleSaleSelection}
            onToggleSaleMode={toggleSaleMode}
            onSellSelectedCards={sellSelectedCards}
            onOpenCollection={() => goTo("collection")}
            onCustomizeShowcase={() => goTo("profile")}
            onOpenCard={openDetails}
            onBattleCard={battleWithCard}
            onOpenHome={() => goTo("home")}
            progression={progression}
          />
        ) : view === "market" ? (
          <MarketPage cards={cards} coins={coins} initialAssetId={marketAssetId} onAccountRefresh={refreshAccount} onError={handleError} onNotice={handleNotice} />
        ) : view === "friends" || view === "trades" ? (
          <RealtimeSocialPage mode={view} cards={cards} onAccountRefresh={refreshAccount} onError={handleError} onNotice={handleNotice} onOpenFriend={openFriendProfile} />
        ) : view === "friend-profile" && selectedFriend ? (
          <FriendProfilePage friend={selectedFriend} onBack={() => goTo("friends")} onError={handleError} onOpenCard={openDetails} />
        ) : view === "battle" ? (
          <BattlePage cards={cards} onOpenCard={openDetails} onError={handleError} onNotice={handleNotice} onNavigate={goTo} onAccountRefresh={refreshAccount} />
        ) : view === "risk-duel" ? (
          <RiskDuelPage cards={cards} onOpenCard={openDetails} onError={handleError} onNotice={handleNotice} onNavigate={goTo} onAccountRefresh={refreshAccount} />
        ) : view === "guild" ? (
          <GuildPage onError={handleError} onOpenMember={(member) => member.isYou ? goTo("profile") : openFriendProfile(member)} />
        ) : view === "notifications" ? (
          <NotificationsPage onError={handleError} onNotice={handleNotice} onAccountRefresh={refreshAccount} onNavigate={goTo} onMarkAllRead={() => setActionPopups([])} />
        ) : <>
        <BoosterHome loading={loading} opening={openingPackType} booster={booster} now={nowTick} onOpen={preparePack} cards={cards} progression={progression} displayName={profile?.displayName || username} />
        <ShopSection stripeConfigured={stripeConfigured} battlePassActive={battlePassActive} busyId={shopBusyId} onBuyCoins={buyCoinPack} onBuyBattlePass={buyBattlePass} />
        </>}
        <footer className="page-footer">
          <span>Wiki Wonders est un projet indépendant, sans affiliation avec Wikipédia ou la Wikimedia Foundation.</span>
          <span>Contenus et images Wikimedia · Licences et auteurs indiqués sur chaque carte.</span>
        </footer>
      </main>
      </div>
      <nav className="mobile-bottom-nav" aria-label="Navigation principale mobile">
        <button aria-current={view === "home" ? "page" : undefined} className={view === "home" ? "nav-active" : ""} onClick={() => goTo("home")} type="button"><NavIcon name="packs" /><span>Paquets</span></button>
        <button aria-current={view === "collection" ? "page" : undefined} className={view === "collection" ? "nav-active" : ""} onClick={() => goTo("collection")} type="button"><NavIcon name="collection" /><span>Collection</span></button>
        <button aria-current={view === "trades" ? "page" : undefined} className={view === "trades" ? "nav-active" : ""} onClick={() => goTo("trades")} type="button"><NavIcon name="trades" /><span>Échanges</span></button>
        <button aria-current={view === "market" ? "page" : undefined} className={view === "market" ? "nav-active" : ""} onClick={() => { setMarketAssetId(""); goTo("market"); }} type="button"><NavIcon name="market" /><span>Marché</span></button>
        <button aria-expanded={mobileMoreOpen} aria-haspopup="true" className={mobileMoreOpen || ["guild", "battle", "risk-duel", "friends", "notifications", "profile", "settings"].includes(view) ? "nav-active" : ""} onClick={() => setMobileMoreOpen((value) => !value)} type="button">
          <NavIcon filled name="dots" /><span>Plus</span>
        </button>
      </nav>
      {mobileMoreOpen && <button aria-label="Fermer le menu" className="mobile-more-backdrop" onClick={() => setMobileMoreOpen(false)} type="button" />}
      {mobileMoreOpen && (
        <div className="mobile-more-sheet" role="menu">
          <button onClick={() => goTo("guild")} role="menuitem" type="button"><NavIcon name="guild" /><span>Guilde</span></button>
          <button onClick={() => goTo("battle")} role="menuitem" type="button"><NavIcon name="battle" /><span>Battle</span></button>
          <button onClick={() => goTo("risk-duel")} role="menuitem" type="button"><NavIcon name="dice" /><span>Duel du risque</span></button>
          <button onClick={() => goTo("friends")} role="menuitem" type="button"><NavIcon name="friends" /><span>Amis</span></button>
          <button onClick={() => goTo("profile")} role="menuitem" type="button"><NavIcon name="profile" /><span>Vitrine</span></button>
          <button onClick={openSettings} role="menuitem" type="button"><NavIcon name="gear" /><span>Paramètres</span></button>
          <button className="mobile-more-signout" onClick={() => { setMobileMoreOpen(false); onSignOut(); }} role="menuitem" type="button">Déconnexion <span>↗</span></button>
        </div>
      )}
      {packPhase && <PackOpening box={packBox} cards={packCards} phase={packPhase} shownCount={shownCount} viewedIndex={viewedIndex} entries={reelCards} winnerIndex={reelWinnerIndex} spinId={spinId} doubleSpeed={doubleSpeed} onToggleDoubleSpeed={toggleDoubleSpeed} onOpenBox={openBox} onNextCard={showNextCard} onPreviousCard={showPreviousCard} onSelectCard={selectRevealedCard} onFinishSpin={finishSpin} onSkip={skipDraw} onCollect={collectPack} onClose={requestClosePack} onOpenCard={openDetails} />}
      {detailsCard && <ArticleDetail card={detailsCard} onClose={closeDetails} />}
    </div>
  );
}

export default function App() {
  const [email, setEmail] = useState("");
  const [checkingSession, setCheckingSession] = useState(true);
  const [startupError, setStartupError] = useState("");
  useEffect(() => {
    let cancelled = false;
    apiRequest("/auth/me").then(({ user }) => {
      if (!cancelled) setEmail(user.email);
    }).catch((error) => {
      if (!cancelled && error.status !== 401) setStartupError(error.message);
    }).finally(() => { if (!cancelled) setCheckingSession(false); });
    return () => { cancelled = true; };
  }, []);
  const handleSignOut = useCallback(async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch (error) {
      if (error.status !== 401) setStartupError(`La déconnexion serveur a échoué : ${error.message}`);
    }
    setEmail("");
  }, []);
  if (checkingSession) return <main className="auth-page"><p className="empty-filter">Vérification de votre session…</p></main>;
  if (startupError) return <main className="auth-page"><div className="auth-panel"><h1>Serveur indisponible</h1><p role="alert">{startupError}</p><button className="primary-button" onClick={() => window.location.reload()} type="button">Réessayer ↻</button></div></main>;
  return email ? <Collection key={email} email={email} onSignOut={handleSignOut} /> : <AuthScreen onAuthenticated={setEmail} />;
}
