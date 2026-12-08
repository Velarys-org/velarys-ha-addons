# Suivi et Maintenance

Cet add-on relie votre installation Home Assistant au service de suivi Velarys. Il signale
régulièrement au central Velarys que l'installation fonctionne, pour que Velarys repère une panne
avant vous, et ce qui la prépare : une sauvegarde qui ne se fait plus, un disque presque plein, une
mise à jour qui traîne ou une intégration qui ne démarre plus.

## Ce que l'add-on envoie

Toutes les cinq minutes environ, un « battement de cœur » qui contient uniquement :

- la version de Home Assistant, et si Home Assistant répond ;
- la version du Supervisor, et s'il se déclare en bonne santé ;
- la version de Home Assistant OS ;
- depuis combien de temps la machine est démarrée ;
- la version de l'add-on, et s'il est réglé pour redémarrer seul (chien de garde), se mettre à jour
  et démarrer avec la machine.

Toutes les quinze minutes environ, il y joint un bilan de santé de l'installation :

- les mises à jour en attente pour Home Assistant, Home Assistant OS, le Supervisor et les
  add-ons (le nom technique de l'add-on et ses versions), et le nombre des autres mises à jour
  disponibles (HACS, modules Zigbee…), sans leur nom ;
- la date de la dernière sauvegarde réussie, si la dernière tentative a échoué, et si au moins une
  copie part hors de la machine (oui ou non, sans dire où) ;
- l'espace disque total et libre ;
- le nom technique des intégrations qui n'arrivent pas à démarrer (par exemple `netatmo`), sans le
  nom que vous leur avez donné ;
- les réparations signalées par Home Assistant, par leur code (hors Spook et avis génériques) ;
- les problèmes que le Supervisor signale sur le système.

C'est le silence qui alerte : si les battements cessent, Velarys sait que l'installation ne
répond plus.

## Ce que l'add-on n'envoie jamais

Rien sur la vie du logement : ni présence, ni caméras, ni serrures, ni calendriers, ni historique
des capteurs, ni journaux. Le seul texte qui part est celui que vous écrivez vous-même dans le
panneau Velarys (ci-dessous) ; pendant une intervention que vous avez autorisée, s'y ajoute le
relevé de ce qu'a fait le compte de Velarys. Ni le nom de vos appareils, de vos pièces ou de vos intégrations, ni
l'emplacement de vos sauvegardes. Velarys ne garde ni ne lit vos sauvegardes : seule leur date lui
parvient. Le contenu exact d'un battement est fixé par un contrat versionné, et le
central refuse tout champ qui n'y figure pas.

## Demandes à Velarys

L'add-on ajoute un panneau **Velarys** dans la barre latérale de Home Assistant, visible des
administrateurs. On y trouve deux actions :

- **Signaler un problème** : quelque chose ne marche plus comme d'habitude ;
- **Demander une intervention** : autoriser Velarys à intervenir sur votre installation, pour une
  durée limitée (voir plus bas).

Le panneau donne aussi les liens vers la lettre d'information de Velarys et ses réseaux sociaux ;
ils s'ouvrent dans un nouvel onglet, et rien n'est chargé depuis ces sites tant qu'on ne clique pas.

Votre message part avec le dernier battement de cœur de l'installation : Velarys sait déjà quelle
version tourne et ce qui répond, sans vous le demander. Il est **chiffré sur la machine** pour le
seul central Velarys, avant même de quitter le logement : les intermédiaires du réseau ne voient
qu'une enveloppe illisible. N'y écrivez ni code d'alarme, ni mot de passe, ni adresse.

Chaque demande s'ouvre ensuite comme une conversation : vous y lisez les réponses de Velarys et
pouvez ajouter des précisions tant qu'elle n'est pas terminée. Une réponse écrite par Velarys n'est
affichée que si elle porte la **signature de Velarys**, vérifiée par la machine elle-même : personne
d'autre, pas même quelqu'un qui prendrait la main sur les serveurs de Velarys, ne peut écrire dans
votre panneau.

**Ce panneau n'est pas un canal d'urgence** et n'est pas surveillé en permanence. Fuite d'eau,
intrusion, panne de chauffage en hiver : appelez directement votre artisan ou les secours.

## Intervention à distance

Quand un problème ne se règle pas par message, vous pouvez autoriser Velarys à intervenir sur votre
Home Assistant, pour une durée que vous choisissez. Rien ne s'ouvre sans votre accord.

Dans le panneau Velarys, cliquez sur **Demander une intervention**, choisissez la durée (1 heure,
4 heures ou 24 heures, sans prolongation automatique) et, si vous le souhaitez, décrivez ce que
Velarys doit faire. Ce message ouvre le fil de l'intervention dans « Vos demandes », où vous
échangez ensuite avec Velarys.

L'add-on fait d'abord une sauvegarde de Home Assistant, qui sert de point de retour. Il active
ensuite le compte « Velarys maintenance » (`velarys-maintenance`) : un administrateur qui ne peut se
connecter que depuis la machine elle-même, avec un mot de passe neuf à chaque intervention. À la
fin, le compte est désactivé et ses connexions sont coupées.

Pendant l'intervention, le panneau affiche l'heure de fin et le prénom de la personne de Velarys
connectée. L'accès se ferme à l'heure choisie, dès que vous cliquez sur **Terminer maintenant**,
quand Velarys indique dans le fil que l'intervention est finie, ou si l'add-on redémarre. Chaque
intervention est inscrite dans le journal de Home Assistant et dans le panneau, avec les pages et
les sections que Velarys a consultées.

La connexion passe par un tunnel Cloudflare réservé à votre installation, ouvert seulement pendant
l'intervention. Elle est chiffrée jusqu'à votre machine : Cloudflare transporte un flux qu'il ne
peut pas lire. Pour y entrer, il faut s'identifier auprès de Cloudflare avec une double
authentification, puis présenter une clé que Velarys a autorisée pour votre installation ; la
machine vérifie elle-même cette clé et la signature de Velarys. Elle vérifie aussi que le tunnel
qu'on lui remet est bien celui que Velarys a autorisé : même quelqu'un qui prendrait la main sur les
serveurs de Velarys ne pourrait pas la brancher sur un autre.

Pour chaque intervention, Velarys garde la preuve de votre accord : l'heure, la durée, et une
empreinte du compte Home Assistant qui l'a donné, sans son nom. Il reçoit aussi le mot de passe du
compte de maintenance, chiffré pour lui seul et inutilisable une fois l'intervention finie, puis le
relevé de ce qu'a fait ce compte. La demande d'intervention n'apparaît dans le panneau qu'une fois
que Velarys a préparé l'accès de votre installation.

## Installation

1. Dans Home Assistant, **Paramètres > Applications > Installer une application**, menu ⋮ en haut
   à droite, **Dépôts**, puis **Ajouter** `https://github.com/Velarys-org/velarys-ha-addons`.
2. Dans le magasin d'applications, ouvrir **Suivi et Maintenance**, dans la section **Velarys**, et
   cliquer sur **Installer**.
3. Dans l'onglet **Configuration**, coller la **clé d'activation** fournie par Velarys, puis
   enregistrer.
4. Dans l'onglet **Info**, activer **Chien de garde** (relance l'add-on s'il s'arrête) et
   **Mise à jour automatique**, laisser **Lancer au démarrage** activé, puis cliquer sur
   **Démarrer**. L'onglet **Journal** confirme l'enrôlement. Velarys voit ces trois réglages à
   distance.

Depuis Home Assistant 2026, les « modules complémentaires » s'appellent des « applications »
(*Apps*) dans l'interface.

L'add-on crée alors l'identité de votre installation : une clé générée sur place, qui ne quitte
jamais votre logement. Le code est retiré de la configuration dès qu'il a servi. Il n'est valable
qu'une fois et quelques heures.

## Options

| Option | Rôle |
|---|---|
| `central_url` | Adresse du central Velarys. Ne pas modifier sans indication de Velarys. |
| `enrollment_code` | Clé d'activation à usage unique, fournie par Velarys. Vide une fois l'add-on relié. |
| `hub_name` | Nom facultatif pour distinguer plusieurs installations (« Résidence secondaire »). Ni adresse ni nom de famille. |
| `log_level` | Niveau de détail du journal de l'add-on. |

## Sauvegardes et restauration

La clé de l'installation est **volontairement exclue des sauvegardes** de Home Assistant. Après une
restauration, ou sur une nouvelle machine, l'add-on demande une nouvelle clé d'activation : une
sauvegarde ne permet donc jamais de se faire passer pour votre installation.

## Fin du suivi

Velarys peut révoquer une installation (fin de contrat, machine remplacée). L'add-on cesse alors
d'envoyer quoi que ce soit et l'indique dans son journal. Vous pouvez aussi simplement arrêter ou
désinstaller l'add-on.

## Réseau

L'add-on n'ouvre aucun port sur la machine ni sur votre box. Le panneau Velarys passe par
l'accès intégré de Home Assistant (« ingress ») : il n'est joignable que depuis Home Assistant,
après connexion. Vers l'extérieur, l'add-on émet des requêtes HTTPS sortantes vers
`hub.velarys.fr`, signées par la clé de l'installation. Pendant une intervention seulement, il lance
aussi le connecteur de Cloudflare (`cloudflared`), qui se connecte lui aussi en sortie : aucun port
ne s'ouvre. Un profil AppArmor limite l'add-on à ses propres fichiers et à ces connexions. Le
connecteur est le seul autre programme qu'il peut lancer, et il tourne dans un profil plus restreint
encore, sans accès aux données de l'add-on.
