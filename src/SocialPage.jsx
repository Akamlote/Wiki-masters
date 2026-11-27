import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "./api.js";
import { getRarity } from "./rarity.js";
import RarityStars from "./RarityStars.jsx";
import { BrandMark, SparkleMark } from "./IconMarks.jsx";
import { sortCollectionCards } from "./collection-sort.js";
import { countryFlag, countryName } from "./countries.js";
import "./economy.css";

function TradeCard({ card, selected, disabled, onClick, label }) {
  const [imageUnavailable, setImageUnavailable] = useState(false);
  const rarity = getRarity(card.rarity);
  useEffect(() => {
    setImageUnavailable(false);
  }, [card.imageUrl]);
  return (
    <button
      aria-label={`${card.title}, ${rarity.label}${selected ? ", sélectionnée" : ""}`}
      aria-pressed={selected}
      className={`trade-visual-card rarity-${rarity.id}${selected ? " trade-visual-selected" : ""}`}
      disabled={disabled}
      onClick={onClick}
      title={label || card.title}
      type="button"
    >
      <span className="trade-visual-art">
        {card.imageUrl && !imageUnavailable ? <img alt="" loading="lazy" onError={() => setImageUnavailable(true)} src={card.imageUrl} /> : <span><BrandMark /><small>Image indisponible</small></span>}
        <i>{selected ? "✓" : disabled ? "◇" : "+"}</i>
      </span>
      <span className={`trade-visual-copy rarity-${rarity.id}`}><strong>{card.title}</strong><small><RarityStars rarityId={rarity.id} /> {rarity.label}</small></span>
    </button>
  );
}

function TradeSide({ title, username, cards, ready, isMine, locked, availableCards, selectedIds, onToggleCard }) {
  return (
    <section className={`trade-side${ready ? " trade-side-ready" : ""}${isMine ? " trade-side-self" : ""}`}>
      <div className="trade-side-heading">
        <span className="trade-player-avatar">{(username || "J").slice(0, 1).toUpperCase()}</span>
        <div><small>{title}</small><h3>{username}</h3></div>
        <span className={`trade-ready-indicator${ready ? " is-ready" : ""}`}><i />{ready ? "Prêt" : "En attente"}</span>
      </div>
      <div className="trade-side-offer">
        <div className="trade-zone-title"><strong>Cartes proposées</strong><small>{cards.length} / 5</small></div>
        {cards.length ? <div className="trade-visual-grid">{cards.map((card) => <TradeCard card={card} key={card.assetId || card.id} selected={isMine} disabled={!isMine || locked} onClick={() => isMine && !locked && onToggleCard(card.assetId)} label={isMine ? `Retirer ${card.title} de votre offre` : card.title} />)}</div>
          : <div className="trade-empty-slot"><span><BrandMark /></span><small>En attente d’une carte</small></div>}
      </div>
      {isMine && <>
        <div className="trade-inventory-heading"><span>Votre collection disponible</span><small>Sélectionnez jusqu’à 5 cartes</small></div>
        <div className="trade-inventory-grid">
          {sortCollectionCards(availableCards.filter((card) => card.ownershipState === "owned" || card.lockId), "rarity-power").map((card) => (
            <TradeCard
              card={card}
              disabled={locked}
              key={card.assetId}
              label={selectedIds.includes(card.assetId) ? `Retirer ${card.title} de l’offre` : `Ajouter ${card.title} à l’offre`}
              onClick={() => onToggleCard(card.assetId)}
              selected={selectedIds.includes(card.assetId)}
            />
          ))}
          {!availableCards.some((card) => card.ownershipState === "owned" || card.lockId) && <p className="trade-inventory-empty">Aucune carte disponible pour cet échange.</p>}
        </div>
      </>}
    </section>
  );
}

export default function SocialPage({ cards, mode = "trades", onError, onNotice, onAccountRefresh, onOpenFriend }) {
  const [friendState, setFriendState] = useState({ friends: [], incoming: [], outgoing: [] });
  const [trades, setTrades] = useState([]);
  const [username, setUsername] = useState("");
  const [friendId, setFriendId] = useState("");
  const [chatFriendId, setChatFriendId] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatDraft, setChatDraft] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [activeTradeId, setActiveTradeId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [localNow, setLocalNow] = useState(Date.now());
  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const chatEndRef = useRef(null);
  const chatAutoScrollRef = useRef(true);
  const lastChatMessageIdRef = useRef(null);
  const chatErrorShown = useRef(false);
  const chatFriend = friendState.friends.find((friend) => friend.id === chatFriendId) || null;
  const activeTrade = trades.find((trade) => trade.id === activeTradeId && trade.isNegotiating) || null;
  const refresh = useCallback(async () => {
    const [friendResult, tradeResult] = await Promise.all([apiRequest("/friends"), apiRequest("/trades")]);
    setFriendState(friendResult);
    setTrades(tradeResult.trades);
    return tradeResult.trades;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let syncing = false;
    async function syncLiveState() {
      if (syncing) return;
      syncing = true;
      const requestStartedAt = Date.now();
      try {
        const [friendResult, tradeResult] = await Promise.all([apiRequest("/friends"), apiRequest("/trades")]);
        if (cancelled) return;
        const requestFinishedAt = Date.now();
        setServerTimeOffset(tradeResult.serverNow - (requestStartedAt + requestFinishedAt) / 2);
        setFriendState(friendResult);
        setTrades(tradeResult.trades);
        setActiveTradeId((current) => {
          if (current && tradeResult.trades.some((trade) => trade.id === current && trade.isNegotiating)) return current;
          const joined = tradeResult.trades.find((trade) => trade.isNegotiating);
          return joined?.id || "";
        });
        await onAccountRefresh();
      } catch (syncError) {
        if (!cancelled) onError(syncError.message);
      } finally {
        syncing = false;
      }
    }
    syncLiveState();
    const syncInterval = window.setInterval(() => {
      if (document.visibilityState === "visible") syncLiveState();
    }, 1600);
    const clockInterval = window.setInterval(() => setLocalNow(Date.now()), 100);
    return () => {
      cancelled = true;
      window.clearInterval(syncInterval);
      window.clearInterval(clockInterval);
    };
  }, [onAccountRefresh, onError]);

  useEffect(() => {
    if (mode !== "friends" || !chatFriendId) {
      setChatMessages([]);
      return undefined;
    }
    let cancelled = false;
    let syncing = false;
    async function syncMessages() {
      if (syncing || document.visibilityState !== "visible") return;
      syncing = true;
      try {
        const result = await apiRequest(`/friends/${chatFriendId}/messages`);
        if (!cancelled) {
          setChatMessages(result.messages);
          chatErrorShown.current = false;
        }
      } catch (error) {
        if (!cancelled && !chatErrorShown.current) {
          onError(error.message);
          chatErrorShown.current = true;
        }
      } finally {
        syncing = false;
      }
    }
    syncMessages();
    const interval = window.setInterval(syncMessages, 1800);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [chatFriendId, mode, onError]);

  useEffect(() => {
    const lastId = chatMessages.at(-1)?.id ?? null;
    if (chatAutoScrollRef.current && lastId !== lastChatMessageIdRef.current) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
    lastChatMessageIdRef.current = lastId;
  }, [chatMessages]);

  async function addFriend(event) {
    event.preventDefault();
    setBusyId("friend");
    try {
      await apiRequest("/friends/requests", { method: "POST", body: { username } });
      setUsername("");
      await refresh();
      onNotice("Demande d’amitié envoyée.");
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function respondFriend(requestId, action) {
    setBusyId(requestId);
    try {
      await apiRequest(`/friends/requests/${requestId}/${action}`, { method: "POST", body: {} });
      await refresh();
      await onAccountRefresh();
      onNotice(action === "accept" ? "Demande d’amitié acceptée." : "Demande d’amitié refusée.");
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const body = chatDraft.trim();
    if (!chatFriend || !body || sendingMessage) return;
    setSendingMessage(true);
    chatAutoScrollRef.current = true;
    try {
      await apiRequest(`/friends/${chatFriend.id}/messages`, { method: "POST", body: { body } });
      setChatDraft("");
      const result = await apiRequest(`/friends/${chatFriend.id}/messages`);
      setChatMessages(result.messages);
    } catch (error) {
      onError(error.message);
    } finally {
      setSendingMessage(false);
    }
  }

  async function createInvitation(event) {
    event.preventDefault();
    if (!friendId) {
      onError("Choisissez un ami avant d’envoyer l’invitation.");
      return;
    }
    setBusyId("create-trade");
    try {
      await apiRequest("/trades", {
        method: "POST",
        body: { friendId: Number(friendId), offerCardIds: [], requestCardIds: [] },
      });
      const recipient = friendState.friends.find((friend) => friend.id === Number(friendId));
      onNotice(`Invitation d’échange envoyée à ${recipient?.username || "votre ami"}.`);
      setFriendId("");
      await Promise.all([refresh(), onAccountRefresh()]);
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function respondTrade(trade, action) {
    setBusyId(trade.id);
    try {
      const result = await apiRequest(`/trades/${trade.id}/${action}`, { method: "POST", body: {} });
      if (result.status === "negotiating") setActiveTradeId(trade.id);
      await Promise.all([refresh(), onAccountRefresh()]);
      onNotice(action === "accept" ? "Échange accepté : la salle en direct est ouverte." : action === "decline" ? "Invitation d’échange refusée." : "Invitation d’échange annulée.");
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function changeRoomOffer(trade, nextIds) {
    if (!trade || nextIds.length > 5) return;
    setBusyId(`${trade.id}-items`);
    try {
      await apiRequest(`/trades/${trade.id}/items`, { method: "POST", body: { assetIds: nextIds } });
      await Promise.all([refresh(), onAccountRefresh()]);
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function toggleReady(trade, ready) {
    setBusyId(`${trade.id}-ready`);
    try {
      const requestStartedAt = Date.now();
      const result = await apiRequest(`/trades/${trade.id}/ready`, { method: "POST", body: { ready } });
      const requestFinishedAt = Date.now();
      setServerTimeOffset(result.serverNow - (requestStartedAt + requestFinishedAt) / 2);
      setTrades((current) => current.map((item) => item.id === trade.id ? {
        ...item,
        [trade.isIncoming ? "recipientReady" : "proposerReady"]: result.ready,
        ...(result.countdownEndsAt ? { countdownEndsAt: result.countdownEndsAt } : { countdownEndsAt: null }),
      } : item));
      await Promise.all([refresh(), onAccountRefresh()]);
    } catch (requestError) {
      onError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  const countdownSeconds = activeTrade?.countdownEndsAt
    ? Math.max(1, Math.ceil((activeTrade.countdownEndsAt - (localNow + serverTimeOffset)) / 1000))
    : 0;

  return (
    <section className="economy-page social-page">
      <div className="economy-heading">
        <div><p className="eyebrow">{mode === "friends" ? "VOTRE CERCLE DE JOUEURS" : "ÉCHANGES · SYNCHRONISATION EN DIRECT"}</p><h1>{mode === "friends" ? "Amis" : "Échanges"}</h1><p>{mode === "friends" ? "Ajoutez des joueurs par pseudo pour comparer vos collections et échanger." : "Envoyez une invitation sans choisir de cartes. Après acceptation, composez vos offres ensemble dans la salle en direct."}</p></div>
        {mode === "trades" && <div className="social-live-pill"><i />SYNC · 1,6 S</div>}
      </div>
      {mode === "friends" && <form className="friend-add-form modern-friend-form" onSubmit={addFriend}>
        <div><p className="eyebrow">NOUVEAU CONTACT</p><label htmlFor="friend-username">Ajouter un ami par pseudo</label></div>
        <input autoComplete="off" id="friend-username" maxLength={18} onChange={(event) => setUsername(event.target.value)} placeholder="Pseudo exact de ton ami" value={username} />
        <button className="primary-button" disabled={busyId === "friend" || !username.trim()} type="submit">{busyId === "friend" ? "Envoi…" : "Envoyer l’invitation"} <span>↗</span></button>
      </form>}

      {mode === "friends" && friendState.incoming.length > 0 && <section className="social-subsection">
        <h2>Invitations reçues <span>{friendState.incoming.length}</span></h2>
        <div className="friend-request-grid">{friendState.incoming.map((request) => <article className="friend-request-card" key={request.id}><span className="trade-player-avatar">{request.from_username.slice(0, 1).toUpperCase()}</span><div><strong>{request.from_username}</strong><small>Souhaite rejoindre ta liste d’amis</small></div><button className="primary-button" disabled={busyId === request.id} onClick={() => respondFriend(request.id, "accept")} type="button">Accepter</button><button className="secondary-button" disabled={busyId === request.id} onClick={() => respondFriend(request.id, "decline")} type="button">Ignorer</button></article>)}</div>
      </section>}

      {mode === "friends" && <section className="social-subsection">
        <div className="social-section-heading"><div><p className="eyebrow">VOTRE CERCLE</p><h2>Mes amis <span>{friendState.friends.length}</span></h2></div></div>
        {friendState.friends.length ? <div className="friend-chips">{friendState.friends.map((friend) => <article className="friend-chip friend-chat-friend" key={friend.id}>
          <button className="friend-chat-profile" onClick={() => onOpenFriend(friend)} type="button"><i><SparkleMark /></i><span className="friend-chat-name">{friend.username}{friend.isOnline && <span className="friend-online-label"><i />En ligne</span>}{friend.countryCode && <span aria-label={countryName(friend.countryCode)} className="guild-country-flag" title={countryName(friend.countryCode)}>{countryFlag(friend.countryCode)}</span>}<small>{friend.battlePoints} pts Battle</small><span>Voir le profil ↗</span></span></button>
          <button aria-pressed={chatFriendId === friend.id} className="friend-chat-action" onClick={() => { setChatFriendId(friend.id); setChatMessages([]); }} type="button">Message</button>
        </article>)}</div> : <p className="empty-filter">Envoyez une invitation par pseudo pour commencer à échanger.</p>}
      </section>}

      {mode === "friends" && chatFriend && <section className="friend-chat-panel" aria-label={`Conversation avec ${chatFriend.username}`}>
        <header><div><p className="eyebrow">MESSAGERIE PRIVÉE</p><h2>Conversation avec {chatFriend.username} {chatFriend.countryCode && <span aria-label={countryName(chatFriend.countryCode)} title={countryName(chatFriend.countryCode)}>{countryFlag(chatFriend.countryCode)}</span>}</h2><small>{chatFriend.isOnline ? "En ligne" : "Messages visibles uniquement par vous deux"}</small></div><button className="text-button" onClick={() => { setChatFriendId(null); setChatMessages([]); }} type="button">Fermer</button></header>
        <ol className="friend-chat-messages" aria-live="polite" onScroll={(event) => {
          const element = event.currentTarget;
          chatAutoScrollRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}>
          {chatMessages.map((message) => <li className={message.isMine ? "friend-chat-message friend-chat-message-mine" : "friend-chat-message"} key={message.id}><div><strong>{message.isMine ? "Vous" : message.senderName}</strong><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</time></div><p>{message.body}</p></li>)}
          {!chatMessages.length && <li className="friend-chat-empty">Aucun message. Lancez la conversation !</li>}
          <li aria-hidden="true" ref={chatEndRef} />
        </ol>
        <form className="friend-chat-compose" onSubmit={sendMessage}><textarea aria-label={`Votre message pour ${chatFriend.username}`} maxLength={1000} onChange={(event) => setChatDraft(event.target.value)} placeholder="Écrire un message…" rows={2} value={chatDraft} /><button className="primary-button" disabled={sendingMessage || !chatDraft.trim()} type="submit">{sendingMessage ? "Envoi…" : "Envoyer"}</button></form>
      </section>}

      {mode === "trades" && <form className="trade-form modern-invite-form" onSubmit={createInvitation}>
        <div className="trade-form-intro"><p className="eyebrow">INVITATION D’ÉCHANGE</p><h2>Inviter un ami dans une salle</h2><p>Choisissez simplement un ami et envoyez-lui une invitation. Vous sélectionnerez vos cartes dans la salle après son acceptation.</p></div>
        <label>Inviter<select onChange={(event) => setFriendId(event.target.value)} value={friendId}><option value="">Choisir un ami…</option>{friendState.friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select></label>
        <button className="primary-button trade-invite-submit" disabled={busyId === "create-trade" || !friendId} type="submit">{busyId === "create-trade" ? "Envoi de l’invitation…" : "Envoyer la proposition"} <span>↗</span></button>
      </form>}

      {mode === "trades" && !activeTrade && <section className="social-subsection">
        <h2>Invitations d’échange <span>{trades.filter((trade) => !trade.isNegotiating).length}</span></h2>
        {trades.filter((trade) => !trade.isNegotiating).length ? <div className="trade-invitation-grid">{trades.filter((trade) => !trade.isNegotiating).map((trade) => <article className="trade-invitation-card" key={trade.id}>
          <div className="trade-invitation-heading"><span className="trade-player-avatar">{(trade.isIncoming ? trade.proposer : trade.recipient).slice(0, 1).toUpperCase()}</span><div><small>{trade.isIncoming ? "INVITATION REÇUE DE" : "INVITATION ENVOYÉE À"}</small><h3>{trade.isIncoming ? trade.proposer : trade.recipient}</h3></div><span className="trade-invitation-live">EN ATTENTE</span></div>
          <div className="trade-invitation-offer"><small>PROPOSITION INITIALE · {trade.offerCards.length} CARTE{trade.offerCards.length > 1 ? "S" : ""}</small><div className="trade-visual-grid">{trade.offerCards.map((card) => <TradeCard card={card} key={card.assetId || card.id} selected={false} disabled onClick={() => {}} />)}</div></div>
          <div className="trade-invitation-actions">{trade.isIncoming ? <><button className="primary-button" disabled={busyId === trade.id} onClick={() => respondTrade(trade, "accept")} type="button">Rejoindre la salle <span>↗</span></button><button className="secondary-button" disabled={busyId === trade.id} onClick={() => respondTrade(trade, "decline")} type="button">Refuser</button></> : <button className="secondary-button" disabled={busyId === trade.id} onClick={() => respondTrade(trade, "cancel")} type="button">Annuler l’invitation</button>}</div>
        </article>)}</div> : <p className="empty-filter">Aucune invitation en attente.</p>}
      </section>}

      {mode === "trades" && activeTrade && <section className="trade-room" aria-label="Salle d’échange en direct">
        <header className="trade-room-header"><div><p className="eyebrow">SALLE PRIVÉE · MISE À JOUR EN DIRECT</p><h2>Échange avec {activeTrade.isIncoming ? activeTrade.proposer : activeTrade.recipient}</h2><p>Chaque changement réinitialise les confirmations pour garder les deux offres parfaitement synchronisées.</p></div><button className="trade-cancel-button" disabled={busyId === activeTrade.id} onClick={() => respondTrade(activeTrade, "cancel")} type="button">Annuler l’échange <span>×</span></button></header>
        <div className="trade-room-status"><span className="trade-room-pulse" /><span>Offres synchronisées automatiquement</span><i>·</i><span>Ajoutez au moins une carte chacun ; la validation s’active ensuite</span></div>
        <div className="trade-room-board">
          <TradeSide
            title={activeTrade.isIncoming ? "TON OFFRE" : "TON OFFRE"}
            username={activeTrade.isIncoming ? activeTrade.recipient : activeTrade.proposer}
            cards={activeTrade.isIncoming ? activeTrade.requestCards : activeTrade.offerCards}
            ready={activeTrade.isIncoming ? activeTrade.recipientReady : activeTrade.proposerReady}
            isMine
            locked={Boolean(busyId)}
            availableCards={activeTrade.ownCards}
            selectedIds={(activeTrade.isIncoming ? activeTrade.requestCards : activeTrade.offerCards).map((card) => card.assetId)}
            onToggleCard={(assetId) => {
              const selected = (activeTrade.isIncoming ? activeTrade.requestCards : activeTrade.offerCards).map((card) => card.assetId);
              changeRoomOffer(activeTrade, selected.includes(assetId) ? selected.filter((id) => id !== assetId) : selected.length < 5 ? [...selected, assetId] : selected);
            }}
          />
          <div className="trade-room-vs"><span>↔</span><strong>ÉCHANGE</strong><i>LIVE</i></div>
          <TradeSide
            title="OFFRE DE TON AMI"
            username={activeTrade.isIncoming ? activeTrade.proposer : activeTrade.recipient}
            cards={activeTrade.isIncoming ? activeTrade.offerCards : activeTrade.requestCards}
            ready={activeTrade.isIncoming ? activeTrade.proposerReady : activeTrade.recipientReady}
            isMine={false}
            locked={Boolean(busyId)}
            availableCards={[]}
            selectedIds={[]}
            onToggleCard={() => {}}
          />
        </div>
        <div className={`trade-confirm-bar${activeTrade.proposerReady && activeTrade.recipientReady ? " trade-confirm-countdown" : ""}`}>
          {activeTrade.proposerReady && activeTrade.recipientReady
            ? <><div className="trade-countdown-number" aria-live="assertive">{countdownSeconds}</div><div><strong>Échange dans {countdownSeconds} seconde{countdownSeconds > 1 ? "s" : ""}</strong><small>Un changement ou une annulation interrompt le compte à rebours.</small></div><button className="trade-cancel-button" disabled={busyId === activeTrade.id} onClick={() => respondTrade(activeTrade, "cancel")} type="button">Annuler maintenant</button></>
            : <><div className="trade-confirm-copy"><strong>{activeTrade[activeTrade.isIncoming ? "recipientReady" : "proposerReady"] ? "Tu es prêt·e pour l’échange" : "Vérifiez les deux offres avant de confirmer"}</strong><small>{!activeTrade.offerCards.length || !activeTrade.requestCards.length ? "Ajoutez au moins une carte chacun pour activer la confirmation." : "Le transfert s’effectue après 5 secondes de confirmation commune."}</small></div><button className={`trade-ready-button${activeTrade[activeTrade.isIncoming ? "recipientReady" : "proposerReady"] ? " trade-ready-active" : ""}`} disabled={Boolean(busyId) || !((activeTrade.isIncoming ? activeTrade.requestCards : activeTrade.offerCards).length) || !((activeTrade.isIncoming ? activeTrade.offerCards : activeTrade.requestCards).length)} onClick={() => toggleReady(activeTrade, !activeTrade[activeTrade.isIncoming ? "recipientReady" : "proposerReady"])} type="button"><i>{activeTrade[activeTrade.isIncoming ? "recipientReady" : "proposerReady"] ? "✓" : ""}</i>{activeTrade[activeTrade.isIncoming ? "recipientReady" : "proposerReady"] ? "Retirer ma confirmation" : "Tout est bon · Confirmer"}</button></>}
        </div>
      </section>}

      {mode === "friends" && friendState.outgoing.length > 0 && <section className="social-subsection"><h2>Demandes d’amitié envoyées <span>{friendState.outgoing.length}</span></h2><div className="friend-chips">{friendState.outgoing.map((request) => <span className="friend-chip" key={request.id}><span className="friend-request-pending-mark" aria-hidden="true" />{request.to_username}</span>)}</div></section>}
    </section>
  );
}
