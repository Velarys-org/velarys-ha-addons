# AGENTS.md

Dépôt **public** des add-ons Home Assistant de Velarys. Aujourd'hui un seul add-on, `velarys/` :
l'agent qui enrôle le hub auprès du central Velarys et lui envoie un battement de cœur signé.

## Mémoire générale (hors dépôt)

Le cadrage (décisions, usecases, pourquoi) vit dans la documentation interne de Velarys, hors de ce
dépôt public. Son emplacement est donné par `CLAUDE.local.md`, non versionné. Ne rien en recopier
ici : ce dépôt ne porte ni chemin local, ni infrastructure, ni donnée client.

## Règles qui ne se discutent pas

- **Rien de secret dans ce dépôt** : il est public. La sécurité tient aux clés, jamais au code.
- **Le contrat appartient au central.** `velarys/vendor/hub-api/` est généré par le dépôt privé
  `velarys-central` (`yarn vendor:hub-api`). Ne jamais l'éditer ici : changer le contrat côté
  central, revendoriser, commiter les deux.
- **Le battement ne porte que de l'état technique.** Jamais de présence, caméra, serrure, calendrier,
  historique ni journal. Un nouveau champ s'ajoute d'abord au contrat côté central, en facultatif
  dans le schéma en cours (retrait ou renommage = nouveau schéma), et **le central est déployé avant
  de publier l'add-on** : l'ancien central refuserait le champ et le hub paraîtrait muet.
- **Le bilan de santé** (`velarys/src/health.ts`, bloc `health` du contrat 0.3.0) rapporte, il ne
  juge pas : les seuils sont au central. Il ne sort que des codes, des versions, des dates et des
  comptes, réduits localement : jamais de titre d'intégration, d'`entity_id`, de nom d'appareil ni
  d'emplacement de sauvegarde (`test/health.test.ts` le vérifie). Les réparations écartées (Spook,
  avis génériques) forment une liste fermée, versionnée ici. Il lit le Supervisor au rôle `default`
  (routes `…/info`) et le WebSocket de HA par le proxy du Supervisor ; vérifié sur la VM HAOS 18.4
  le 2026-11-23, sans refus du Supervisor ni d'AppArmor. Une lecture en échec vaut `null` et un code
  dans `probeErrors`, jamais un battement bloqué.
- **La clé privée ne sort pas du hub** : `/data/identity/` est exclu des sauvegardes
  (`backup_exclude` dans `config.yaml`, deux motifs car le Supervisor compare au chemin complet).
- **Icône de barre latérale** : `panel_icon` n'accepte qu'une icône MDI (vérifié dans le
  Supervisor) ; `mdi:alpha-v-box` faute de mieux. La tuile de marque sert au panneau lui-même.
- **Aucun port publié sur l'hôte**, uniquement du HTTPS sortant vers le central. Le panneau Velarys
  (ingress, `src/panel.ts`, port interne 8099) n'accepte que le proxy d'ingress du Supervisor
  (`172.30.32.2`), exige l'en-tête `x-velarys-panel` sur toute écriture et sert une CSP stricte
  sans aucune ressource externe (rien ne doit sortir du logement pour afficher la page). Le
  Supervisor installe un panneau d'ingress **masqué** (`ingress_panel: false`) : l'agent l'affiche
  une seule fois (témoin `/data/panel-shown`), un client qui le masque ensuite n'est pas contredit.
- **Demandes (contrat 0.4.0)** : le texte du client est scellé sur le hub (HPKE, `seal.ts` du
  contrat) avant la signature. Pour le central de production, la clé de scellement est **épinglée**
  dans le contrat (`PINNED_SEAL_KEYS`), jamais lue sur le réseau : le tunnel pourrait la remplacer.
  Le hub garde sa propre copie de ce que le client écrit (`/data/tickets.json`) : le central ne lui
  renvoie jamais ce texte. Pas de canal d'urgence, pas de délai affiché : le panneau le dit.
- **Rien de libre ne s'affiche sans signature (contrat 0.5.0)** : une réponse de Velarys est soit un
  message type (code de liste fermée, texte dans `panel/panel.js`, aligné sur l'admin), soit un texte
  libre signé par passkey (WebAuthn), vérifié **sur le hub** contre `PINNED_REPLY_KEYS` avant tout
  affichage. Une signature refusée = message masqué, jamais affiché « à tout hasard ». La réponse
  arrive scellée pour la clé X25519 du hub (`identity.json`, hors sauvegardes, envoyée signée).
- **Fenêtre de création** : l'icône de l'action choisie en tête, l'avertissement au même style que
  celui de la vue (encadré ambre léger), la garantie de chiffrement à côté du bouton d'envoi, et
  « Annuler » en simple texte. Sous 560 px, la fenêtre devient un panneau qui monte du bas.
- **Avertissement « urgence »** : dans la fenêtre de création (là où le client décide d'écrire) et
  au bas de la vue d'une demande ; pas sur l'accueil, où il doublonnait (choix d'Arnaud).
- **Panneau pour des personnes peu techniques** : deux grandes actions en haut (problème, et
  intervention, fermée tant que le tunnel du hub n'est pas prêt). **Hub pas encore relié ou
  révoqué** (`GET api/state`, lu comme `tickets.enrollment()`) : les deux actions grisées, la liste
  masquée, et un encadré dans la zone centrale dit quoi faire (coller la clé d'activation,
  enregistrer, redémarrer) avec un lien de contact vers le site (décision d'Arnaud, 07/12/2026).
  Puis **une seule liste** de demandes en **carnet** (un seul objet à lignes séparées par un filet, pas de cartes : un carré
  d'état à la signature de la marque, l'état en mot coloré, la menthe réservée au point « Nouvelle
  réponse » ; les ouvertes dans une boîte, les terminées et archivées repliées dans une **seconde
  boîte** détachée par un espace (07/12/2026, elles semblaient soudées) ; pas de pagination, les
  50 plus récentes du contrat suffisent au rythme d'un client), puis un filet et le bloc lettre + réseaux
  (« La lettre de Velarys » avec son bouton, action principale ; « Nous suivre » en simples liens
  dessous) sur fond neutre sans teinte (le vert a été refusé), motif ribbon de la marque en filigrane (même tuile que `--vproof-v` du
  site, dense dans le coin bas-gauche et dissoute vers le haut-droite pour laisser le titre net) : lettre d'information et réseaux, liens sortants en
  nouvel onglet ; adresses recopiées de `src/data/social.ts` du site, à changer des deux côtés).
  « Proposer une idée » est **mis de côté** (2026-11-24, « ça ne presse pas ») : la carte est retirée,
  le type `evolution` reste au contrat et au central, les idées déjà envoyées restent lisibles. Création en fenêtre ; une demande s'ouvre en **vue** du panneau
  (`#/demande/<id>`, retour du navigateur compris), jamais en fenêtre (demande d'Arnaud). Dates
  relatives (« il y a 5 min »), date exacte au survol. Textes courts, aucun jargon.
- **Intervention à distance** (`src/intervention.ts`, ouverte par le client depuis le panneau, niveau
  administrateur) : sauvegarde de HA par l'intégration backup de Core, certificat TLS jetable
  (`src/cert.ts`, ECDSA P-256 auto-signé, encodé à la main pour rester sans dépendance), relais
  (`src/relay.ts`, TLS terminé sur le hub puis flux TCP brut vers HA, sans en-tête de proxy,
  `127.0.0.1:8443`), compte « Velarys maintenance » (`velarys-maintenance`, administrateur,
  `local_only`) activé avec un mot de passe neuf. Fermeture à l'échéance ou par le client ; au
  démarrage de l'agent, le compte est **toujours** désactivé et une session orpheline close.
  Contraintes vérifiées sur HA 2026.11 (`src/ha-actions.ts`) : le jeton du Supervisor est
  administrateur mais **pas propriétaire**, donc `admin_change_password` est refusé et le mot de
  passe change en supprimant puis recréant l'identifiant ; cette suppression vise un nom
  d'utilisateur, d'où la règle de ne l'appeler que si **notre** compte a un identifiant (jamais
  toucher un compte du client). Ni le mot de passe ni la clé du certificat ne sont écrits sur
  disque. L'intervention reste fermée tant que la réponse du central au battement ne dit pas le
  tunnel du hub prêt (`interventionAvailable`, gardé dans `/data/intervention.json`). **Pas de
  session sans preuve** (`src/intervention-central.ts`, contrat 0.6.0) : si le central n'enregistre
  pas l'accord (heure, durée, empreinte du compte HA, empreinte du certificat signée par la clé du
  hub, mot de passe scellé), la session est annulée. La fin lui est remise, et renvoyée au battement
  suivant si elle n'est pas passée. Le jeton du tunnel reçu en réponse ne vit qu'en mémoire.
  La note facultative du client (« Que doit faire Velarys ? ») devient le premier message d'une
  demande de type `intervention` créée par le central : le fil de la session, dans « Vos demandes ».
  **Une intervention est une demande comme une autre** (07/12/2026) : plus de section « Vos
  interventions » ; la ligne porte la durée réelle et qui s'est connecté, la vue de la demande
  ouvre sur les faits de la session (retrouvée par `ticketId` dans les 10 sessions de l'historique ;
  au-delà, le fil seul) et intercale le relevé entre les messages. La carte « Intervention
  terminée » se masque d'une croix (id de session dans `localStorage`) et mène à la demande. **Seule exception à « rien de libre, aucune commande »** : le
  message type `intervention_done` de ce fil fait fermer la session par l'agent (relevé toutes les
  10 s pendant la session, raison `velarys`) ; il ne peut que retirer un accès.
  **Relevé d'activité** (`src/activity.ts`) : le relais lit une **copie** du flux en clair (rien
  n'est modifié ni retardé) et note pages chargées, sections ouvertes (commandes propres à une page,
  hors lectures des 3 premières secondes du frontend) et actions ; le reste est du détail technique,
  masqué par défaut. HA est une application d'une seule page : une navigation n'envoie rien au
  serveur, d'où des sections déduites plutôt que des URL. Jamais relevés : le message `auth` du
  WebSocket, les paramètres d'URL, une valeur saisie (seuls quelques champs d'identifiants sont
  repris). Gardé sur disque pendant la session, joint scellé à la fin. **Le client voit pages,
  sections et actions** (`CLIENT_KINDS`), mais **pages et sections seules par défaut**
  (`CLIENT_DEFAULT_KINDS`, ce que compte aussi le résumé) ; « Tout voir » ajoute les actions
  (décision d'Arnaud du 07/12/2026, qui assouplit celle du 01/12 : requêtes et commandes brutes
  inquiétaient plus qu'elles ne rassuraient, elles restent réservées au central). Le relevé complet
  ne va qu'au central.
  **Intervenants autorisés** (décision d'Arnaud, 01/12/2026) : le relais exige un certificat client
  (TLS mutuel) et n'accepte que les clés de la liste du hub, **signée par une passkey de gérant**
  (`manager` dans `PINNED_REPLY_KEYS`) et vérifiée ici (`intervention-central.ts`, `technicians`) :
  ce hub, pas plus ancienne que la liste appliquée. Un central compromis ne peut ni ajouter quelqu'un
  ni rejouer une ancienne liste. Sans liste non vide, l'intervention n'est pas offerte.
  **Tunnel signé** (contrat 0.8.0, `velarys.technicians/2`) : la liste nomme aussi le tunnel du hub
  (`tunnelId`), et `doOpen` ne lance `cloudflared` qu'avec un jeton qui le désigne
  (`tokenMatchesTunnel`, champ `t` du jeton) ; sinon la session est annulée (`tunnel_mismatch`),
  compte désactivé. Sans cela, un central compromis pouvait remettre, pendant une session ouverte par
  le client, le jeton d'un tunnel à lui, routé droit vers HA (connexion vue comme locale), sans
  Access ni relais. Une liste de l'ancien format n'offre plus l'intervention. Une nouvelle
  liste coupe aussitôt les connexions d'un intervenant retiré. Le client voit le prénom de qui est
  connecté (« Julien, de Velarys ») ; le relevé note qui a fait quoi. Depuis le contrat 0.7.0, le
  battement remonte aussi les **identifiants** des intervenants connectés (`connectedTechnicians`,
  et `connectedTechnicianIds` à la fermeture) : le central en tire « connecté maintenant » et la
  date de dernière utilisation de chaque poste. Le fil d'une demande se relit toutes les 5 s.
- **`velarys/apparmor.txt` confine l'agent** (note de sécurité 8/8) : lecture de `/app`, écriture dans
  `/data` seulement, un seul programme lancé hors Node, d'où l'`ENTRYPOINT` direct du `Dockerfile`
  (sans le `docker-entrypoint.sh` de l'image, qui passe par un shell). Ce programme est
  **`cloudflared`** (tunnel de maintenance, `src/tunnel.ts`), lancé pendant une intervention
  seulement, sous **son propre profil enfant** (`cx -> cloudflared`) : réseau et certificats, `/data`
  refusé (la clé du hub y vit). Le profil enfant est indenté, car le Supervisor ne renomme que la
  ligne `profile` en début de ligne. Vérifié sur la VM le 2026-12-01, en `complain` puis en enforce :
  aucun accès hors règles. Binaire officiel à version et SHA-256 épinglées dans le `Dockerfile`
  (étape dédiée, la construction échoue si l'empreinte diffère) ; jeton passé par `TUNNEL_TOKEN`,
  jamais en argument. Toute fonction qui touche un nouveau
  fichier, lance un programme ou ouvre un autre type de connexion se teste d'abord sur la VM avec
  `complain` dans les flags du profil, en lisant les lignes `apparmor="ALLOWED"` du journal `audit`
  de l'hôte (`ha host logs -t audit`), puis sans.
- **`velarys/DOCS.md` a un double sur le site velarys.fr** : la page de suivi envoyée aux clients
  (dépôt du site, `src/i18n/pages/suivi.js`, en français et en anglais). Une évolution qui change ce
  que dit `DOCS.md` (données envoyées, options, installation, sauvegardes) se reporte aussi là-bas.
  Son URL française est le `url:` de `config.yaml` (lien « Visitez la page » de l'onglet Info), à la
  demande d'Arnaud le 2026-11-19 : elle est donc publique via ce dépôt, mais reste noindex côté site.

## Développement

Dans `velarys/` : Yarn 4 (`nodeLinker: node-modules`), Node 24, TypeScript, Vitest.

- `yarn test` : l'agent contre un faux central qui vérifie réellement les signatures.
- `yarn typecheck`, `yarn build`.
- Essai hors Home Assistant : `DATA_DIR`, `SUPERVISOR_URL` et `SUPERVISOR_TOKEN` surchargent `/data`
  et l'API Supervisor.

## Canaux : stable (`main`) et bêta (`beta`)

Home Assistant ne sait pas servir deux versions d'un même add-on selon l'installation. Le canal se
choisit donc **par l'URL du dépôt** ajoutée sur le hub :

- **stable** : `https://github.com/Velarys-org/velarys-ha-addons`, branche `main`, celle des clients ;
- **bêta** : `https://github.com/Velarys-org/velarys-ha-addons#beta`, branche `beta`, ajoutée sur les
  seuls hubs de test. Version en `x.y.z-beta.N`, `stage: experimental`, nom suffixé « (bêta) ».

Le Supervisor identifie un dépôt par l'empreinte de son URL **branche comprise** : l'add-on bêta est
un autre add-on, avec son propre `/data` et donc **sa propre identité**. Passer un hub d'un canal à
l'autre = désinstaller l'un, installer l'autre, réenrôler avec un nouveau code, révoquer l'ancien hub
dans l'admin. **Jamais les deux installés sur une même machine** (deux hubs battraient). Le central
affiche le canal, lu dans la version de l'agent.

Exception assumée à « pas de branche » : `beta` est une branche de **publication**, pas de travail.
Une fonction pas encore publiée se développe sur `beta` (jamais sur `main`, que les clients lisent :
`config.yaml`, `DOCS.md`). Promotion : fusionner `beta` dans `main` en remettant le nom, `stage`,
`repository.yaml` et une version sans suffixe, puis repartir `beta` de `main` au cycle suivant.

## Publication

Augmenter `version` dans `velarys/config.yaml` (et `package.json`, `CHANGELOG.md`) puis pousser sur
`main` ou sur `beta` : `.github/workflows/builder.yaml` construit l'image amd64 et aarch64 avec les actions
`home-assistant/builder`, puis le manifeste multi-arch `ghcr.io/velarys-org/velarys-ha-addon`. Une
version déjà publiée n'est jamais reconstruite, et seul `main` déplace l'étiquette `latest`. **Le package GHCR doit rester public**, sinon les
hubs ne peuvent pas le tirer.

Git : commit direct sur `main` ou `beta` (voir les canaux ci-dessus), pas d'autre branche.
