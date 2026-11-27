# Wiki Wonders

Application locale de collection de cartes inspirées d’articles Wikipédia. Les articles et les images viennent des API publiques Wikimedia/MediaWiki. Les cartes affichent leur résumé, le lien vers l’article et, quand les métadonnées sont fournies, l’auteur et la licence de l’image.

## Démarrer

Prérequis : Node.js 20 ou plus récent. La base de données est PostgreSQL : soit hébergée (Supabase, voir plus bas), soit embarquée localement sans rien installer.

Sous Windows, double-cliquez sur `start.bat`. Il installe les dépendances si nécessaire, lance l’API et l’interface, puis ouvre `http://localhost:5173/`. Gardez cette même adresse et le même dossier de projet pour retrouver vos comptes et données.

Ou depuis un terminal :

```sh
npm install
npm run dev
```

### Partager temporairement le site avec un ami

Double-cliquez une seule fois sur `start-partage.bat`. Le script compile la version de production, télécharge `cloudflared` depuis les publications officielles de Cloudflare (et vérifie le SHA-256 annoncé par GitHub), choisit un port local disponible et crée un tunnel HTTPS temporaire. Envoyez à votre ami l’adresse `https://….trycloudflare.com` affichée dans la fenêtre. Il crée son compte sur cette page ; vous pourrez ensuite vous ajouter avec vos pseudos pour utiliser le marché et les échanges. Si le partage est déjà lancé, réutilisez le même lien au lieu de relancer le fichier `.bat`.

Laissez la fenêtre ouverte et le PC allumé avec Internet : fermer le tunnel ou éteindre le PC rend immédiatement le site inaccessible. Le lien temporaire change au prochain lancement. Les données restent dans votre dossier `data` ; le tunnel ne copie pas la base chez Cloudflare. Aucune configuration de routeur, adresse IP publique ou inscription Cloudflare n’est nécessaire.

**À réserver aux essais entre proches :** TryCloudflare est un tunnel de test sans garantie de disponibilité, pas un hébergement de production. Cloudflare relaie les requêtes du navigateur vers ton PC ; la base reste sur le PC (ou chez Supabase si `DATABASE_URL` est configurée), mais n’entre pas d’informations privées ou sensibles dans l’application. Le lien donne accès à la page de création de compte à toute personne qui le possède ; ferme la fenêtre pour couper l’accès. Cloudflare impose aussi ses limites de tunnel temporaire. Pour un site permanent ou un accès restreint, il faudra ensuite configurer un tunnel nommé avec contrôle d’accès ou un hébergeur.

Pour lancer la version compilée :

```sh
npm run build
npm run start
```

L’application locale utilise le port `5173` pour l’interface et `3001` pour son API ; le mode de partage choisit automatiquement un port disponible. Sans configuration, les comptes sont enregistrés dans une base PostgreSQL embarquée ([PGlite](https://pglite.dev)) dans le dossier `data/pglite`. Pour déplacer ce dossier, définissez `WIKI_WONDERS_DATA` avant de lancer le serveur. Pour utiliser une base hébergée, voir la section Supabase ci-dessous.

## Comptes, collection et économie

Les comptes sont stockés dans PostgreSQL (local ou Supabase) ; les mots de passe sont dérivés avec scrypt et les sessions utilisent un cookie HttpOnly. Les collections et profils sont conservés par le serveur de cette installation, pas seulement dans le navigateur.

Chaque nouvelle carte est générée côté serveur à partir d’un article Wikimedia et ajoutée au compte lors de la validation du tirage. Une carte possédée peut être vendue pour une pièce ou mise aux enchères. Les mises sont réservées ; si un autre joueur surenchérit, la mise précédente est remboursée et une notification est créée. Une annonce est verrouillée jusqu’à la fin de son compte à rebours, et un compte ne peut pas publier plus de cinq annonces actives. Le prix de départ et la durée suggérés dépendent de la rareté. Le serveur règle les enchères échues même si la page du marché n’est pas ouverte.

Les joueurs peuvent s’ajouter par pseudo. Une invitation d’échange ouvre une salle synchronisée : chaque joueur peut voir les cartes illustrées des deux côtés, ajuster jusqu’à cinq cartes, puis confirmer. Si les deux joueurs sont prêts et ont chacun choisi au moins une carte, un compte à rebours de cinq secondes démarre ; une modification l’annule et réinitialise les confirmations, et chaque joueur peut annuler l’échange. Les duels amicaux se jouent en huit tours : l’attaquant choisit une carte de son deck pour lancer trois questions, tandis qu’une absence au choix déclenche une sélection automatique après 30 secondes. Une absence à une question inflige aussi des dégâts. Le joueur remportant un tour reçoit entre 15 et 30 points, conservés dans le score du duel. Les cartes peuvent être vendues une par une ou par sélection multiple, à raison d’une pièce chacune.

Le classement « Guilde » compare votre collection à celles de vos amis acceptés : les cartes disponibles rapportent de 1 à 7 points selon leur rareté. Le fil d’activité local est explicitement simulé et récupère les miniatures des articles via l’API Wikipédia, avec un état visible si aucune image n’est disponible.

Une invitation d’échange ne choisit ni ne bloque de carte : l’ami l’accepte d’abord, puis la salle commune s’ouvre pour que chacun compose son offre en direct. Les cartes de la collection proposent aussi un duel d’entraînement local, qui compare attaque, défense et puissance sans modifier l’inventaire ni les pièces.

Toutes les cartes proposées dans une salle sont verrouillées jusqu’au transfert, au refus ou à l’annulation. Les enchères montrent une boîte de mise dédiée, un tri par date de publication ou fin imminente, ainsi que les pseudos et montants des mises réelles ; leur actualisation s’effectue toutes les 2,5 secondes lorsque le marché est ouvert. Les annonces et enchères de démonstration ne sont pas présentées comme des joueurs réels. Les opérations de pièces, ventes, enchères, récompenses de duel et échanges sont vérifiées et exécutées par le serveur avec des transactions PostgreSQL, exécutées une à la fois grâce à un verrou consultatif (`pg_advisory_xact_lock`) afin qu’aucune pièce ne soit dépensée deux fois.

**Portée locale :** le serveur écoute uniquement sur la boucle locale. Marché, comptes, amis et échanges ne sont partagés qu’entre les comptes utilisant cette même installation ; ce n’est pas un service en ligne accessible à distance. La base n’est pas chiffrée et aucune procédure de récupération de mot de passe n’est fournie. Sauvegardez le dossier `data` avant toute réinstallation ou suppression.

## Paquets et cartes

L’accueil propose six paquets gratuits : Classique, Importé, Prisme, Exotique, Marché noir et Archives. Chaque tirage contient jusqu’à cinq nouveaux articles, avec des raretés et probabilités propres au paquet. Les cartes ont des statistiques de jeu et un état d’usure fictifs ; ceux-ci ne décrivent pas les personnes ou sujets des articles. Toutes les cartes, y compris celle qui va être révélée, restent visibles dans la roulette. Le bouton « ×2 Vitesse » réduit de moitié la durée de la roulette et mémorise le choix dans le navigateur pour le compte courant ; « Passer le tirage » reste disponible.

Les résumés et images dépendent d’une connexion Internet et de la disponibilité des API Wikimedia. En cas d’indisponibilité, l’application affiche une erreur et conserve un visuel de remplacement clairement distinct d’une image chargée. Les contenus restent soumis à leurs licences respectives. Wiki Wonders est un projet indépendant, sans affiliation avec Wikipédia ou la Wikimedia Foundation.

## Boutique (pièces et Pass de combat)

Une section boutique apparaît sous les paquets (et via le bouton « + » du solde de pièces dans l’en-tête) avec quatre paliers de pièces et un **Pass de combat** à vie : une fois acheté, il divise par deux le temps de recharge des trois paquets, double leur réserve maximale de charges et double le nombre de cartes obtenues à chaque tirage. Les cartes restent purement cosmétiques : le Pass de combat n’accélère et n’augmente que l’accès aux paquets, il ne donne aucun avantage de jeu sur les duels.

Les paiements passent par **Stripe Checkout** (page de paiement hébergée par Stripe, aucune donnée de carte bancaire ne transite par ce serveur). Pour activer les achats réels :

1. Créez un fichier `.env` à la racine du projet (il est ignoré par git, jamais commité) avec :
   ```
   STRIPE_SECRET_KEY=sk_live_ou_sk_test_votre_cle_secrete
   ```
2. Relancez le serveur (`start.bat`, `start-partage.bat` ou `npm run dev`/`npm run start`).

**Sans `STRIPE_SECRET_KEY` configurée**, la boutique reste visible mais affiche un message d’avertissement explicite et les boutons d’achat sont désactivés : aucun paiement n’est simulé et aucune pièce n’est jamais créditée sans confirmation réelle de Stripe. Le serveur crée une session de paiement Stripe, redirige vers la page Stripe, puis vérifie le statut du paiement (`payment_status === "paid"`) au retour avant de créditer le compte ; chaque session de paiement n’est traitée qu’une seule fois. Les prix proposés (1,99 € à 19,99 €, Pass de combat à 7,99 €) sont indicatifs et modifiables dans `src/shop-config.js`.

## Base de données hébergée sur Supabase

Le serveur lit la variable `DATABASE_URL`. Lorsqu’elle est définie, il se connecte à ce PostgreSQL au lieu de la base locale ; les tables sont créées automatiquement au premier démarrage (le script est idempotent et se trouve dans `server/schema.sql`).

1. Créez un projet sur [supabase.com](https://supabase.com) et notez le mot de passe de la base.
2. Dans le projet, cliquez sur **Connect** et copiez la chaîne de connexion **Session pooler** (compatible IPv4, port `5432`). Le *Transaction pooler* (port `6543`) fonctionne aussi.
3. Ajoutez-la au fichier `.env` à la racine du projet (voir `.env.example`), en remplaçant `[YOUR-PASSWORD]` :
   ```
   DATABASE_URL=postgresql://postgres.<ref-projet>:<mot-de-passe>@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```
4. Relancez le serveur : la console affiche `Wiki Wonders database: PostgreSQL (DATABASE_URL)`.

La connexion est chiffrée (TLS). Pour qu’elle soit aussi authentifiée, téléchargez le certificat dans **Project Settings → Database → SSL Configuration** et indiquez son chemin dans `DATABASE_SSL_CA`. `DATABASE_POOL_SIZE` (10 par défaut) règle le nombre de connexions simultanées.

**Sécurité :** la Row Level Security est activée sur toutes les tables, sans aucune policy. Le serveur, connecté en propriétaire des tables, n’est pas concerné, mais l’API REST publique de Supabase (clés `anon` / `publishable`) ne peut ni lire ni modifier les comptes, hash de mots de passe ou pièces. N’ajoutez pas de policy ouvrant ces tables, et ne partagez jamais la chaîne `DATABASE_URL` : elle donne un accès complet à la base. Les conseillers Supabase signaleront « RLS enabled, no policy » : c’est voulu.

Pour de bonnes performances, hébergez le serveur Node dans la même région que le projet Supabase : chaque requête de l’API fait plusieurs allers-retours vers la base.

## Déploiement sur Vercel

Vercel sert le front-end compilé (`dist/`) et exécute l’API dans une fonction serverless, `api/index.js`, vers laquelle `vercel.json` redirige toutes les routes `/api/*`. La base doit être hébergée, par exemple sur Supabase : le mode PGlite local ne fonctionne pas sur Vercel.

1. Dans **Vercel → Project → Settings → Environment Variables**, ajoutez `DATABASE_URL` pour l’environnement *Production* (et *Preview* si besoin). Prenez la chaîne **Transaction pooler** de Supabase (port `6543`), mieux adaptée au serverless :
   ```
   postgresql://postgres.<ref-projet>:<mot-de-passe>@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```
   Si vous utilisez la boutique, ajoutez aussi `STRIPE_SECRET_KEY`.
2. Déployez la branche qui contient la migration PostgreSQL. Les variables d’environnement ne s’appliquent qu’aux déploiements lancés après leur ajout : redéployez après les avoir modifiées.
3. Vérifiez `https://<votre-domaine>/api/health` : la réponse doit être `{"ok":true,...}`.

`vercel.json` place la fonction dans la région `dub1` (Dublin), à côté d’un projet Supabase en `eu-west-1`. Changez-la si votre projet Supabase est dans une autre région. Chaque instance ouvre au plus 3 connexions (`DATABASE_POOL_SIZE` pour modifier cette valeur). Les enchères expirées et les combats bloqués sont réglés à l’arrivée des requêtes, puisqu’aucun minuteur ne tourne en continu en serverless.

## Tests

```sh
npm test
npm run build
```
