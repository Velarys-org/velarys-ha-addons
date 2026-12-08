// Panneau Velarys (ingress de l'add-on). Aucune dépendance, aucune ressource externe : tout est servi
// par l'add-on, par chemins relatifs (le Supervisor le publie sous /api/hassio_ingress/<jeton>/).
// Écrit pour des personnes peu techniques : trois grandes actions, une liste, des fenêtres simples.
'use strict';

const MAX_CHARS = 2000;
const NB = ' ';

const T = {
  fr: {
    subtitle: 'Suivi et maintenance',
    title: `Comment pouvons-nous vous aider${NB}?`,
    back: 'Vos demandes',
    notFound: 'Cette demande est introuvable.',
    justNow: 'à l’instant',
    actionsTitle: 'Que souhaitez-vous faire',
    ctaAssistance: 'Signaler un problème',
    ctaAssistanceHint: 'Quelque chose ne marche plus comme d’habitude.',
    ctaEvolution: 'Proposer une idée',
    ctaEvolutionHint: 'Un scénario, un appareil à ajouter, une pièce à équiper.',
    ctaIntervention: 'Demander une intervention',
    ctaInterventionHint: 'Autoriser Velarys à intervenir sur votre installation.',
    soon: 'Bientôt',
    interventionUnavailable: 'Pas encore disponible pour votre installation. Contactez Velarys.',
    interventionActiveHint: 'Une intervention est en cours.',
    interventionDialogTitle: 'Autoriser une intervention',
    interventionIntro: 'Velarys pourra ouvrir votre Home Assistant et en modifier les réglages, pendant la durée que vous choisissez.',
    interventionFactBackup: 'Une sauvegarde est faite juste avant.',
    interventionFactSee: 'Vous voyez ici quand Velarys est connecté.',
    interventionFactStop: 'Vous pouvez arrêter à tout moment, et l’accès se coupe tout seul à la fin.',
    durationLabel: `Pendant combien de temps${NB}?`,
    durations: { 3600: '1 heure', 14400: '4 heures', 86400: '24 heures' },
    interventionSecure: 'La connexion est chiffrée jusqu’à ce boîtier.',
    allow: 'Autoriser',
    allowing: 'Préparation…',
    endNow: 'Terminer maintenant',
    session: {
      opening: ['Préparation de l’accès…', 'Sauvegarde de sécurité en cours. Cela peut prendre une minute.'],
      waiting: ['En attente de Velarys', (until) => `Accès ouvert jusqu’à ${until}.`],
      connected: ['Velarys est connecté', (since, until) => `Depuis ${since}. L’accès se coupe tout seul à ${until}.`],
      closing: ['Fermeture de l’accès…', ''],
      ended: ['Intervention terminée', (at) => `À ${at}. L’accès de Velarys est coupé.`],
      endedByVelarys: ['Velarys a terminé l’intervention', (at) => `À ${at}. Son accès est coupé. Ses explications sont dans les messages.`],
      failed: ['L’accès n’a pas pu s’ouvrir', ''],
    },
    noteLabel: `Que doit faire Velarys${NB}? (facultatif)`,
    writeToVelarys: 'Écrire à Velarys',
    seeDetails: 'Voir le détail',
    dismiss: 'Masquer',
    setup: {
      title: 'Votre installation n’est pas encore reliée à Velarys',
      steps: [
        'Dans Home Assistant, ouvrez Paramètres › Applications › Velarys, onglet Configuration.',
        `Collez la clé d’activation reçue de Velarys dans le champ «${NB}Clé d’activation${NB}», puis enregistrez.`,
        'Redémarrez l’application (onglet Info). Ce panneau s’ouvre dans la minute.',
      ],
      help: `Pas reçu de clé, ou besoin d’aide${NB}?`,
    },
    revokedSetup: {
      title: 'Le suivi Velarys est arrêté sur ce boîtier',
      help: 'Pour le reprendre, ou pour toute question,',
    },
    contactCta: 'contactez Velarys',
    contactUrl: 'https://www.velarys.fr/#contact',
    interventionErrors: {
      not_available: 'L’intervention à distance n’est pas encore disponible pour votre installation. Contactez Velarys.',
      busy: 'Une intervention est déjà en cours.',
      backup_failed: 'La sauvegarde de sécurité a échoué, rien n’a été ouvert. Réessayez, ou appelez Velarys.',
      account_conflict: `Un compte «${NB}velarys${NB}» existe déjà sur ce Home Assistant, rien n’a été ouvert. Appelez Velarys.`,
      tunnel_mismatch: 'Par sécurité, rien n’a été ouvert : l’accès proposé ne correspondait pas à celui que Velarys a autorisé pour votre installation. Appelez Velarys.',
      note_too_long: `Le message dépasse 2${NB}000 caractères.`,
      default: 'Rien n’a été ouvert. Réessayez dans quelques minutes, ou appelez Velarys.',
    },
    closeReason: { expired: 'Durée écoulée', customer: 'Arrêtée par vous', restart: 'Close au redémarrage', velarys: 'Terminée par Velarys' },
    sessionFacts: {
      authorized: 'Autorisée',
      authorizedValue: (date, length) => `${date}, pour ${length}`,
      who: 'Velarys',
      end: 'Fin',
      running: (until) => `En cours, jusqu’à ${until}`,
      endValue: (reason, at) => `${reason}, à ${at}`,
    },
    activityIntro: 'Entre les messages, ce que Velarys a consulté.',
    activityAll: 'Tout voir',
    activityLess: 'Pages et sections seulement',
    connectedAt: (at, names) => `${names && names.length ? `${names.join(' et ')}, de Velarys,` : 'Velarys'} connecté à ${at}`,
    connectedTitle: (names) =>
      names.length ? `${names.join(' et ')}, de Velarys, ${names.length > 1 ? 'sont connectés' : 'est connecté'}` : 'Velarys est connecté',
    notConnected: 'Velarys ne s’est pas connecté',
    activityError: 'Le relevé ne peut pas s’afficher pour l’instant.',
    activityKind: { page: 'Page', section: 'Section', action: 'Action', request: 'HTTP', ws: 'WS' },
    followTitle: 'La lettre de Velarys',
    letterText: 'Nos chantiers et nos conseils, un e-mail par mois au plus.',
    socialsTitle: 'Nous suivre',
    letterCta: 'Recevoir la lettre',
    newTitle: { assistance: 'Signaler un problème', evolution: 'Proposer une idée' },
    newLabel: {
      assistance: `Que se passe-t-il${NB}? Depuis quand, dans quelle pièce${NB}?`,
      evolution: `Qu’aimeriez-vous que votre logement fasse de plus${NB}?`,
    },
    privacyHint: 'N’écrivez ni code d’alarme, ni mot de passe, ni adresse.',
    urgentTitle: 'Une urgence ?',
    urgentText: `Fuite d’eau, intrusion, panne de chauffage en hiver${NB}: appelez directement votre artisan ou les secours (17, 18 ou 112). Ce panneau n’est pas surveillé en permanence.`,
    cancel: 'Annuler',
    send: 'Envoyer',
    sending: 'Envoi…',
    sentTitle: 'Demande envoyée',
    sent: 'Merci. Velarys vous répond ici, ou par téléphone.',
    viewRequest: 'Voir ma demande',
    close: 'Fermer',
    encryption: 'Votre message est chiffré sur ce boîtier, et seul Velarys peut le lire.',
    listTitle: 'Vos demandes',
    empty: 'Vous n’avez encore envoyé aucune demande.',
    noOpen: 'Aucune demande en cours.',
    showClosed: (n) => `Afficher les demandes terminées (${n})`,
    hideClosed: 'Masquer les demandes terminées',
    showArchived: (n) => `Afficher les archives (${n})`,
    hideArchived: 'Masquer les archives',
    noText: 'Texte non conservé sur ce boîtier.',
    loading: 'Chargement…',
    listError: 'Vos demandes ne peuvent pas s’afficher pour l’instant.',
    counter: (n) => `${n.toLocaleString('fr-FR')} / 2${NB}000`,
    kind: { assistance: 'Problème signalé', evolution: 'Idée proposée', intervention: 'Intervention à distance' },
    status: { new: 'Reçue', in_progress: 'En cours', closed: 'Terminée' },
    outcome: { done: { assistance: 'Réglée', evolution: 'Réalisée', intervention: 'Réglée' }, declined: 'Non retenue' },
    newReply: 'Nouvelle réponse',
    you: 'Vous',
    velarys: 'Velarys',
    unverified: 'Un message n’a pas pu être vérifié : il n’est pas affiché.',
    replyLabel: 'Ajouter un message',
    liveWait: (n) => `Mise à jour dans ${n}${NB}s`,
    liveBusy: 'Mise à jour…',
    liveTitle: 'Mettre à jour maintenant',
    closedNote: 'Cette demande est terminée. Pour autre chose, faites une nouvelle demande.',
    templates: {
      received: 'Bien reçu. Nous revenons vers vous.',
      need_details: `Pouvez-vous nous en dire un peu plus${NB}: quel appareil, dans quelle pièce, depuis quand${NB}?`,
      checking: 'Nous regardons l’état technique de votre installation.',
      will_call: 'Nous allons vous appeler pour en parler.',
      visit_needed: 'Il faut passer chez vous. Nous vous contactons pour fixer un rendez-vous.',
      fixed: 'C’est réglé. Dites-nous si le problème revient.',
      quote_coming: 'Merci pour l’idée. Nous vous préparons une proposition.',
      not_possible: 'Ce n’est pas possible pour le moment. Nous vous expliquons pourquoi de vive voix.',
      intervention_done: 'Intervention terminée. Nous avons coupé notre accès à votre installation.',
    },
    errors: {
      not_enrolled: 'Ce boîtier n’est pas encore relié à Velarys. Le panneau fonctionnera une fois l’installation terminée.',
      revoked: 'Le suivi Velarys de ce boîtier est arrêté.',
      empty: 'Le message est vide.',
      message_too_long: `Le message dépasse 2${NB}000 caractères.`,
      tickets_disabled: 'Les demandes ne sont pas encore ouvertes. Contactez Velarys par téléphone ou par e-mail.',
      rate_limited: 'Plusieurs messages sont déjà partis aujourd’hui depuis ce boîtier. Réessayez demain, ou appelez Velarys.',
      ticket_closed: 'Cette demande est terminée. Faites une nouvelle demande.',
      unreachable: `Velarys est injoignable pour l’instant. Votre message n’est pas parti${NB}: réessayez dans quelques minutes.`,
      default: 'Le message n’a pas pu partir. Réessayez plus tard, ou appelez Velarys.',
    },
    date: 'fr-FR',
  },
  en: {
    subtitle: 'Monitoring and maintenance',
    title: 'How can we help you?',
    back: 'Your requests',
    notFound: 'This request cannot be found.',
    justNow: 'just now',
    actionsTitle: 'What would you like to do',
    ctaAssistance: 'Report a problem',
    ctaAssistanceHint: 'Something no longer works as usual.',
    ctaEvolution: 'Suggest an idea',
    ctaEvolutionHint: 'A scene, a device to add, a room to equip.',
    ctaIntervention: 'Request an intervention',
    ctaInterventionHint: 'Allow Velarys to work on your installation.',
    soon: 'Coming soon',
    interventionUnavailable: 'Not available for your installation yet. Please contact Velarys.',
    interventionActiveHint: 'An intervention is in progress.',
    interventionDialogTitle: 'Allow an intervention',
    interventionIntro: 'Velarys will be able to open your Home Assistant and change its settings, for the time you choose.',
    interventionFactBackup: 'A backup is made just before.',
    interventionFactSee: 'You can see here when Velarys is connected.',
    interventionFactStop: 'You can stop at any time, and access ends on its own at the end.',
    durationLabel: 'For how long?',
    durations: { 3600: '1 hour', 14400: '4 hours', 86400: '24 hours' },
    interventionSecure: 'The connection is encrypted all the way to this device.',
    allow: 'Allow',
    allowing: 'Preparing…',
    endNow: 'End now',
    session: {
      opening: ['Preparing access…', 'Safety backup in progress. This can take a minute.'],
      waiting: ['Waiting for Velarys', (until) => `Access open until ${until}.`],
      connected: ['Velarys is connected', (since, until) => `Since ${since}. Access ends on its own at ${until}.`],
      closing: ['Closing access…', ''],
      ended: ['Intervention ended', (at) => `At ${at}. Velarys no longer has access.`],
      endedByVelarys: ['Velarys finished the intervention', (at) => `At ${at}. Access is closed. Details are in the messages.`],
      failed: ['Access could not be opened', ''],
    },
    noteLabel: 'What should Velarys do? (optional)',
    writeToVelarys: 'Write to Velarys',
    seeDetails: 'See details',
    dismiss: 'Dismiss',
    setup: {
      title: 'Your installation is not linked to Velarys yet',
      steps: [
        'In Home Assistant, open Settings › Apps › Velarys, Configuration tab.',
        'Paste the activation key you received from Velarys into the “Activation key” field, then save.',
        'Restart the app (Info tab). This panel opens within a minute.',
      ],
      help: 'No key received, or need help?',
    },
    revokedSetup: {
      title: 'Velarys monitoring has been stopped on this device',
      help: 'To resume it, or for any question,',
    },
    contactCta: 'contact Velarys',
    contactUrl: 'https://www.velarys.fr/en#contact',
    interventionErrors: {
      not_available: 'Remote intervention is not available for your installation yet. Please contact Velarys.',
      busy: 'An intervention is already in progress.',
      backup_failed: 'The safety backup failed, nothing was opened. Try again, or call Velarys.',
      account_conflict: 'A “velarys” account already exists on this Home Assistant, nothing was opened. Please call Velarys.',
      tunnel_mismatch: 'For your safety, nothing was opened: the access offered did not match the one Velarys authorised for your installation. Please call Velarys.',
      note_too_long: 'The message is longer than 2,000 characters.',
      default: 'Nothing was opened. Try again in a few minutes, or call Velarys.',
    },
    closeReason: { expired: 'Time is up', customer: 'Stopped by you', restart: 'Closed on restart', velarys: 'Finished by Velarys' },
    sessionFacts: {
      authorized: 'Allowed',
      authorizedValue: (date, length) => `${date}, for ${length}`,
      who: 'Velarys',
      end: 'End',
      running: (until) => `In progress, until ${until}`,
      endValue: (reason, at) => `${reason}, at ${at}`,
    },
    activityIntro: 'Between the messages, what Velarys looked at.',
    activityAll: 'Show everything',
    activityLess: 'Pages and sections only',
    connectedAt: (at, names) => `${names && names.length ? `${names.join(' and ')}, from Velarys,` : 'Velarys'} connected at ${at}`,
    connectedTitle: (names) =>
      names.length ? `${names.join(' and ')}, from Velarys, ${names.length > 1 ? 'are' : 'is'} connected` : 'Velarys is connected',
    notConnected: 'Velarys did not connect',
    activityError: 'The record cannot be shown right now.',
    activityKind: { page: 'Page', section: 'Section', action: 'Action', request: 'HTTP', ws: 'WS' },
    followTitle: 'The Velarys newsletter',
    letterText: 'Our projects and tips, one email a month at most.',
    socialsTitle: 'Follow us',
    letterCta: 'Get the newsletter',
    newTitle: { assistance: 'Report a problem', evolution: 'Suggest an idea' },
    newLabel: {
      assistance: 'What is happening? Since when, in which room?',
      evolution: 'What else would you like your home to do?',
    },
    privacyHint: 'Do not write any alarm code, password or address.',
    urgentTitle: 'An emergency?',
    urgentText: 'Water leak, break-in, heating failure in winter: call your tradesperson or the emergency services (112) directly. This panel is not monitored around the clock.',
    cancel: 'Cancel',
    send: 'Send',
    sending: 'Sending…',
    sentTitle: 'Request sent',
    sent: 'Thank you. Velarys will reply here, or by phone.',
    viewRequest: 'View my request',
    close: 'Close',
    encryption: 'Your message is encrypted on this device, and only Velarys can read it.',
    listTitle: 'Your requests',
    empty: 'You have not sent any request yet.',
    noOpen: 'No request in progress.',
    showClosed: (n) => `Show closed requests (${n})`,
    hideClosed: 'Hide closed requests',
    showArchived: (n) => `Show archived requests (${n})`,
    hideArchived: 'Hide archived requests',
    noText: 'Text not kept on this device.',
    loading: 'Loading…',
    listError: 'Your requests cannot be shown right now.',
    counter: (n) => `${n.toLocaleString('en-GB')} / 2,000`,
    kind: { assistance: 'Problem reported', evolution: 'Idea suggested', intervention: 'Remote intervention' },
    status: { new: 'Received', in_progress: 'In progress', closed: 'Done' },
    outcome: { done: { assistance: 'Resolved', evolution: 'Done', intervention: 'Resolved' }, declined: 'Not taken forward' },
    newReply: 'New reply',
    you: 'You',
    velarys: 'Velarys',
    unverified: 'A message could not be verified and is not shown.',
    replyLabel: 'Add a message',
    liveWait: (n) => `Updating in ${n}s`,
    liveBusy: 'Updating…',
    liveTitle: 'Update now',
    closedNote: 'This request is closed. For anything else, please send a new request.',
    templates: {
      received: 'Received. We will get back to you.',
      need_details: 'Could you tell us a bit more: which device, which room, since when?',
      checking: 'We are looking at the technical state of your installation.',
      will_call: 'We will call you to talk it through.',
      visit_needed: 'A visit is needed. We will contact you to set a date.',
      fixed: 'It is fixed. Let us know if the problem comes back.',
      quote_coming: 'Thank you for the idea. We are preparing a proposal.',
      not_possible: 'This is not possible for now. We will explain why in person.',
      intervention_done: 'Intervention finished. We have closed our access to your installation.',
    },
    errors: {
      not_enrolled: 'This device is not linked to Velarys yet. The panel will work once the installation is complete.',
      revoked: 'Velarys monitoring has been stopped on this device.',
      empty: 'The message is empty.',
      message_too_long: 'The message is longer than 2,000 characters.',
      tickets_disabled: 'Requests are not open yet. Please contact Velarys by phone or email.',
      rate_limited: 'Several messages have already been sent from this device today. Try again tomorrow, or call Velarys.',
      ticket_closed: 'This request is closed. Please send a new request.',
      unreachable: 'Velarys cannot be reached right now. Your message was not sent: try again in a few minutes.',
      default: 'The message could not be sent. Try again later, or call Velarys.',
    },
    date: 'en-GB',
  },
};

const lang = (navigator.language || 'fr').toLowerCase().startsWith('fr') ? 'fr' : 'en';
const t = T[lang];
document.documentElement.lang = lang;
for (const el of document.querySelectorAll('[data-t]')) {
  const value = t[el.dataset.t];
  if (typeof value === 'string') el.textContent = value;
}

const $ = (id) => document.getElementById(id);
const chars = (text) => [...text].length;
const fmtDate = new Intl.DateTimeFormat(t.date, { dateStyle: 'medium', timeStyle: 'short' });
const rtfShort = new Intl.RelativeTimeFormat(t.date, { numeric: 'auto', style: 'short' });
const rtfLong = new Intl.RelativeTimeFormat(t.date, { numeric: 'auto', style: 'long' });

/** « il y a 5 min », « hier », « il y a 10 j » : la date exacte reste au survol. */
function ago(iso) {
  const sec = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const abs = Math.abs(sec);
  if (abs < 45) return t.justNow;
  if (abs < 3600) return rtfShort.format(Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtfShort.format(Math.round(sec / 3600), 'hour');
  if (abs < 30 * 86400) return rtfShort.format(Math.round(sec / 86400), 'day');
  if (abs < 365 * 86400) return rtfLong.format(Math.round(sec / (30 * 86400)), 'month');
  return rtfLong.format(Math.round(sec / (365 * 86400)), 'year');
}

function timeEl(iso, className) {
  const el = document.createElement('time');
  if (className) el.className = className;
  el.dateTime = iso;
  el.title = fmtDate.format(new Date(iso));
  el.textContent = ago(iso);
  return el;
}
const errorText = (code) => t.errors[code] || t.errors.default;
const SEEN_KEY = 'velarys-seen';

let tickets = [];
let loaded = false;
let openTicketId = null;

function setStatus(el, text, tone) {
  el.textContent = text || '';
  el.dataset.tone = tone || '';
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json', 'x-velarys-panel': '1' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error('request failed'), { code: (data && data.error) || 'default' });
  return data;
}

// Réponses déjà vues, pour signaler « Nouvelle réponse » : confort local, jamais indispensable.
function seen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
  } catch {
    return {};
  }
}
function markSeen(ticket) {
  try {
    const s = seen();
    s[ticket.id] = lastVelarys(ticket)?.id || null;
    localStorage.setItem(SEEN_KEY, JSON.stringify(s));
  } catch {
    /* stockage indisponible : on affiche seulement moins d'indices */
  }
}
const lastVelarys = (ticket) => [...ticket.thread].reverse().find((m) => m.author === 'velarys' && m.state === 'ok');
const hasNewReply = (ticket) => {
  const last = lastVelarys(ticket);
  return Boolean(last) && seen()[ticket.id] !== last.id;
};

function statusLabel(ticket) {
  if (ticket.status === 'closed' && ticket.outcome) {
    return ticket.outcome === 'done' ? t.outcome.done[ticket.kind] : t.outcome.declined;
  }
  return t.status[ticket.status] || ticket.status;
}

function pill(ticket) {
  const span = document.createElement('span');
  span.className = `pill pill-${ticket.status}`;
  span.textContent = statusLabel(ticket);
  return span;
}

function messageText(m) {
  if (m.template) return t.templates[m.template] || '';
  return m.text;
}

// --- Liste -------------------------------------------------------------------------------------

const CLOSED_KEY = 'velarys-show-closed';
function readShowClosed() {
  try {
    return localStorage.getItem(CLOSED_KEY) === '1';
  } catch {
    return false;
  }
}
let showClosed = readShowClosed();
/** Les archives restent repliées à chaque visite. */
let showArchived = false;

/** Une ligne du carnet : carré d'état, type et date, extrait, état en mots. */
function ticketItem(ticket) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `row row-${ticket.status}`;
  btn.addEventListener('click', () => {
    location.hash = `#/demande/${ticket.id}`;
  });

  const mark = document.createElement('span');
  mark.className = 'row-mark';
  mark.setAttribute('aria-hidden', 'true');

  const main = document.createElement('span');
  main.className = 'row-main';

  const head = document.createElement('span');
  head.className = 'row-head';
  const kind = document.createElement('span');
  kind.className = 'row-kind';
  kind.textContent = t.kind[ticket.kind] || ticket.kind;
  head.append(kind, timeEl(ticket.createdAt, 'row-date'));

  const text = document.createElement('span');
  text.className = ticket.text === null ? 'row-text muted' : 'row-text';
  // textContent, jamais innerHTML : aucun texte n'est interprété.
  text.textContent = ticket.text === null ? t.noText : ticket.text;

  const foot = document.createElement('span');
  foot.className = 'row-foot';
  const state = document.createElement('span');
  state.className = 'row-state';
  state.textContent = statusLabel(ticket);
  foot.append(state);
  const session = ticket.kind === 'intervention' ? sessionOfTicket(ticket.id) : null;
  if (session) {
    const sub = document.createElement('span');
    sub.className = 'row-sub';
    sub.textContent = sessionLine(session);
    foot.append(sub);
  }
  if (hasNewReply(ticket)) {
    const flag = document.createElement('span');
    flag.className = 'new-reply';
    flag.textContent = t.newReply;
    foot.append(flag);
  }
  main.append(head, text, foot);

  const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chevron.setAttribute('viewBox', '0 0 24 24');
  chevron.setAttribute('class', 'row-go');
  chevron.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M9 6l6 6-6 6');
  chevron.append(path);

  btn.append(mark, main, chevron);
  li.append(btn);
  return li;
}

/** Ouvertes dans le carnet ; terminées et archivées (90 jours) dans un second, replié et détaché. */
function renderList() {
  const open = tickets.filter((x) => x.status !== 'closed');
  const closed = tickets.filter((x) => x.status === 'closed' && !x.archived);
  const archived = tickets.filter((x) => x.archived);
  $('tickets').replaceChildren(...open.map(ticketItem));
  $('tickets-closed').replaceChildren(...closed.map(ticketItem));
  $('tickets-archived').replaceChildren(...archived.map(ticketItem));
  $('past').hidden = closed.length === 0 && archived.length === 0;

  if (tickets.length === 0) setStatus($('list-status'), t.empty);
  else if (open.length === 0) setStatus($('list-status'), t.noOpen);
  else setStatus($('list-status'), '');

  const toggle = $('toggle-closed');
  toggle.hidden = closed.length === 0;
  toggle.setAttribute('aria-expanded', String(showClosed));
  toggle.classList.toggle('open', showClosed);
  $('toggle-closed-label').textContent = showClosed ? t.hideClosed : t.showClosed(closed.length);
  $('closed-wrap').hidden = !showClosed || closed.length === 0;

  const toggleArchived = $('toggle-archived');
  toggleArchived.hidden = archived.length === 0;
  toggleArchived.setAttribute('aria-expanded', String(showArchived));
  toggleArchived.classList.toggle('open', showArchived);
  $('toggle-archived-label').textContent = showArchived ? t.hideArchived : t.showArchived(archived.length);
  $('archived-wrap').hidden = !showArchived || archived.length === 0;
}

$('toggle-archived').addEventListener('click', () => {
  showArchived = !showArchived;
  renderList();
});

$('toggle-closed').addEventListener('click', () => {
  showClosed = !showClosed;
  try {
    localStorage.setItem(CLOSED_KEY, showClosed ? '1' : '0');
  } catch {
    /* sans stockage, le choix vaut pour cette visite */
  }
  renderList();
});

async function refresh() {
  if (!tickets.length) setStatus($('list-status'), t.loading);
  if (enrollment !== 'enrolled') refreshState();
  try {
    tickets = await api('GET', 'api/tickets');
    loaded = true;
    renderList();
    if (openTicketId) renderThread();
  } catch (error) {
    $('tickets').replaceChildren();
    $('tickets-closed').replaceChildren();
    $('tickets-archived').replaceChildren();
    $('past').hidden = true;
    if (['not_enrolled', 'revoked'].includes(error.code)) {
      // L'encadré du haut dit quoi faire ; la liste reste simplement vide.
      enrollment = error.code;
      renderSetup();
      setStatus($('list-status'), t.empty);
    } else setStatus($('list-status'), t.listError, 'warn');
  }
}

// --- Boîtier relié ou non à Velarys -------------------------------------------------------------
// Tant que l'add-on n'est pas relié (clé d'activation pas encore saisie), ou après un arrêt du suivi,
// les deux actions sont fermées et l'encadré du haut dit quoi faire.

/** 'enrolled', 'not_enrolled', 'revoked', ou `null` (agent plus ancien : rien n'est fermé). */
let enrollment = null;

async function refreshState() {
  try {
    enrollment = (await api('GET', 'api/state')).enrollment;
  } catch {
    /* agent antérieur : l'état reste celui déduit de la liste */
  }
  renderSetup();
}

function renderSetup() {
  const blocked = enrollment === 'not_enrolled' || enrollment === 'revoked';
  $('setup').hidden = !blocked;
  // Rien à lister tant que le hub n'est pas relié : la section reviendrait vide.
  document.querySelector('.requests').hidden = blocked;
  for (const btn of document.querySelectorAll('.action[data-kind]:not([data-kind="intervention"])')) btn.disabled = blocked;
  if (blocked) {
    const texts = enrollment === 'revoked' ? t.revokedSetup : t.setup;
    $('setup').dataset.state = enrollment;
    $('setup-title').textContent = texts.title;
    const steps = texts.steps || [];
    $('setup-steps').hidden = steps.length === 0;
    $('setup-steps').replaceChildren(...steps.map((step) => Object.assign(document.createElement('li'), { textContent: step })));
    $('setup-help').textContent = `${texts.help} `;
    $('setup-contact').textContent = t.contactCta;
    $('setup-contact').href = t.contactUrl;
  }
  renderSession();
}

// --- Nouvelle demande --------------------------------------------------------------------------

let newKind = 'assistance';
let lastSentId = null;

function updateCounter() {
  const n = chars($('new-message').value.trim());
  $('new-counter').textContent = t.counter(n);
  $('new-counter').classList.toggle('over', n > MAX_CHARS);
}

function openNew(kind) {
  newKind = kind;
  $('new-title').textContent = t.newTitle[kind];
  // L'icône de la carte cliquée, pour que la fenêtre se rattache à l'action choisie.
  const icon = document.querySelector(`.action[data-kind="${kind}"] .action-icon svg`);
  $('new-icon').replaceChildren(...(icon ? [icon.cloneNode(true)] : []));
  $('new-label').textContent = t.newLabel[kind];
  $('new-message').value = '';
  setStatus($('new-status'), '');
  $('new-compose').hidden = false;
  $('new-sent').hidden = true;
  updateCounter();
  $('new-dialog').showModal();
  $('new-message').focus();
}

for (const btn of document.querySelectorAll('.action[data-kind]:not([data-kind="intervention"])')) {
  if (!btn.disabled) btn.addEventListener('click', () => openNew(btn.dataset.kind));
}
$('new-message').addEventListener('input', updateCounter);

$('new-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('new-message').value.trim();
  if (!text) return setStatus($('new-status'), t.errors.empty, 'warn');
  if (chars(text) > MAX_CHARS) return setStatus($('new-status'), t.errors.message_too_long, 'warn');
  const send = $('new-send');
  send.disabled = true;
  send.textContent = t.sending;
  try {
    const created = await api('POST', 'api/tickets', { kind: newKind, message: text });
    lastSentId = created.id;
    // La confirmation reste dans la fenêtre : c'est là que le client regarde.
    $('new-compose').hidden = true;
    $('new-sent').hidden = false;
    $('new-view').focus();
    await refresh();
  } catch (error) {
    setStatus($('new-status'), errorText(error.code), 'warn');
  } finally {
    send.disabled = false;
    send.textContent = t.send;
  }
});

// --- Fil d'une demande -------------------------------------------------------------------------

function bubble(author, when, text, extraClass) {
  const li = document.createElement('li');
  li.className = `bubble bubble-${author}${extraClass ? ` ${extraClass}` : ''}`;
  const meta = document.createElement('span');
  meta.className = 'bubble-meta';
  meta.append(`${author === 'client' ? t.you : t.velarys} · `, timeEl(when));
  const p = document.createElement('p');
  p.textContent = text;
  li.append(meta, p);
  return li;
}

function renderThread() {
  const ticket = tickets.find((x) => x.id === openTicketId);
  for (const el of ['thread-title', 'thread-meta', 'thread', 'reply-form', 'closed-note']) $(el).hidden = !ticket;
  if (!ticket) {
    $('thread-session').hidden = true;
    setStatus($('detail-status'), tickets.length || loaded ? t.notFound : t.loading);
    return;
  }
  setStatus($('detail-status'), '');
  $('thread-title').textContent = t.kind[ticket.kind] || ticket.kind;
  $('thread-meta').replaceChildren(timeEl(ticket.createdAt), document.createTextNode(' · '), pill(ticket));

  // Le fil, et pour une intervention le relevé de ce que Velarys a consulté, intercalé par heure.
  const items = [{ at: ticket.createdAt, node: bubble('client', ticket.createdAt, ticket.text === null ? t.noText : ticket.text, ticket.text === null ? 'muted' : '') }];
  let hidden = 0;
  for (const m of ticket.thread) {
    if (m.state === 'unverified') {
      hidden += 1;
      continue;
    }
    const text = m.state === 'missing' ? t.noText : messageText(m);
    items.push({ at: m.createdAt, node: bubble(m.author, m.createdAt, text, m.state === 'missing' ? 'muted' : '') });
  }
  const session = ticket.kind === 'intervention' ? sessionOfTicket(ticket.id) : null;
  renderSessionFacts(session);
  if (session) {
    loadActivity(session);
    const events = activityCache.get(session.id)?.events || [];
    for (const e of events.filter((x) => showAllActivity || DEFAULT_ACTIVITY.includes(x.kind))) items.push({ at: e.at, node: activityItem(e) });
  }
  items.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const list = $('thread');
  list.replaceChildren(...items.map((i) => i.node));
  if (hidden) {
    const li = document.createElement('li');
    li.className = 'thread-warning';
    li.textContent = t.unverified;
    list.append(li);
  }
  const closed = ticket.status === 'closed';
  $('reply-form').hidden = closed;
  $('closed-note').hidden = !closed;
  markSeen(ticket);
  renderList();
}

// --- Fil vivant : une demande ouverte se relit toutes les 5 s ----------------------------------
// Un anneau se vide pendant l'attente, l'icône tourne pendant la lecture ; un clic relit tout de suite.
// Onglet masqué : on attend son retour plutôt que d'interroger pour rien.

const LIVE_MS = 5000;
let liveTimer = null;
let liveTick = null;
let liveNext = 0;

function setLive(state) {
  const el = $('live');
  el.dataset.state = state;
  if (state === 'wait') {
    // Relance l'animation de l'anneau depuis le début.
    el.classList.remove('run');
    void el.offsetWidth;
    el.classList.add('run');
  }
  updateLiveText();
}

function updateLiveText() {
  const busy = $('live').dataset.state === 'busy';
  $('live-text').textContent = busy ? t.liveBusy : t.liveWait(Math.max(1, Math.ceil((liveNext - Date.now()) / 1000)));
}

async function liveRefresh() {
  clearTimeout(liveTimer);
  if (!openTicketId) return;
  if (document.hidden) {
    liveTimer = setTimeout(liveRefresh, 1000);
    return;
  }
  setLive('busy');
  const started = Date.now();
  await refresh();
  // L'icône tourne au moins un instant : une lecture trop rapide resterait invisible.
  await new Promise((r) => setTimeout(r, Math.max(0, 400 - (Date.now() - started))));
  scheduleLive();
}

function scheduleLive() {
  clearTimeout(liveTimer);
  if (!openTicketId) return;
  liveNext = Date.now() + LIVE_MS;
  setLive('wait');
  liveTimer = setTimeout(liveRefresh, LIVE_MS);
}

function startLive() {
  clearInterval(liveTick);
  liveTick = setInterval(updateLiveText, 1000);
  scheduleLive();
}

function stopLive() {
  clearTimeout(liveTimer);
  clearInterval(liveTick);
}

$('live').title = t.liveTitle;
$('live').addEventListener('click', () => {
  if ($('live').dataset.state !== 'busy') liveRefresh();
});

// --- Vues : l'accueil, ou une demande (#/demande/<id>), sans fenêtre ---------------------------

function route() {
  const match = /^#\/demande\/([0-9a-f-]{36})$/i.exec(location.hash);
  const id = match ? match[1] : null;
  if (id !== openTicketId) {
    $('reply-message').value = '';
    setStatus($('reply-status'), '');
  }
  openTicketId = id;
  $('view-home').hidden = Boolean(id);
  $('view-detail').hidden = !id;
  if (id) {
    renderThread();
    startLive();
    // Fil pas encore connu ici (intervention tout juste ouverte) : le relire sans attendre.
    if (!tickets.some((x) => x.id === id)) liveRefresh();
  } else {
    stopLive();
    renderList();
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
$('back').addEventListener('click', (event) => {
  event.preventDefault();
  location.hash = '#/';
});

$('reply-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('reply-message').value.trim();
  if (!text) return setStatus($('reply-status'), t.errors.empty, 'warn');
  if (chars(text) > MAX_CHARS) return setStatus($('reply-status'), t.errors.message_too_long, 'warn');
  const send = $('reply-send');
  send.disabled = true;
  send.textContent = t.sending;
  try {
    await api('POST', `api/tickets/${openTicketId}/messages`, { message: text });
    $('reply-message').value = '';
    setStatus($('reply-status'), '');
    await refresh();
  } catch (error) {
    setStatus($('reply-status'), errorText(error.code), 'warn');
  } finally {
    send.disabled = false;
    send.textContent = t.send;
  }
});

// --- Intervention à distance ---------------------------------------------------------------------
// L'état vit sur l'agent : le panneau le relit souvent pendant une session (Velarys connecté ou non),
// rarement le reste du temps.

let intervention = null;
let interventionTimer = null;
const fmtTime = new Intl.DateTimeFormat(t.date, { timeStyle: 'short' });
const hhmm = (iso) => fmtTime.format(new Date(iso));
/** Une intervention terminée reste affichée en tête une journée, sauf si le client la masque. */
const ENDED_VISIBLE_MS = 24 * 3600_000;
const DISMISSED_KEY = 'velarys-dismissed-session';
function dismissedSession() {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}
$('session-dismiss').setAttribute('aria-label', t.dismiss);
$('session-dismiss').title = t.dismiss;
$('session-dismiss').addEventListener('click', () => {
  try {
    localStorage.setItem(DISMISSED_KEY, $('session-dismiss').dataset.session || '');
  } catch {
    /* sans stockage, la carte reviendra à la prochaine visite */
  }
  $('session').hidden = true;
});

function minutesText(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}${NB}h${m ? ` ${m}${NB}min` : ''}` : `${m}${NB}min`;
}

function renderSession() {
  const card = $('session');
  const cta = $('cta-intervention');
  const hint = $('cta-intervention-hint');
  const badge = $('soon');
  if (!intervention) {
    card.hidden = true;
    return;
  }
  const { phase, session, history, error, available } = intervention;

  const blocked = enrollment === 'not_enrolled' || enrollment === 'revoked';
  // La carte d'action : ouverte seulement si le boîtier est relié, le tunnel prêt et aucune session en cours.
  cta.disabled = blocked || !available || phase !== 'idle';
  // « Bientôt » ne vaut que pour un agent qui ne connaît pas l'intervention ; ici le texte de la carte dit tout.
  badge.hidden = true;
  // Hub pas encore relié : l'encadré du dessus dit déjà quoi faire, la carte garde sa description.
  hint.textContent = blocked ? t.ctaInterventionHint : !available ? t.interventionUnavailable : phase !== 'idle' ? t.interventionActiveHint : t.ctaInterventionHint;

  let state = null;
  let text = '';
  if (phase === 'opening') state = 'opening';
  else if (phase === 'closing') state = 'closing';
  else if (phase === 'active' && session) {
    state = session.connected ? 'connected' : 'waiting';
    text = session.connected
      ? t.session.connected[1](hhmm(session.firstConnectedAt || session.openedAt), hhmm(session.expiresAt))
      : t.session.waiting[1](hhmm(session.expiresAt));
  } else if (error) {
    state = 'failed';
    text = t.interventionErrors[error] || t.interventionErrors.default;
  } else if (history[0] && Date.now() - new Date(history[0].closedAt).getTime() < ENDED_VISIBLE_MS && history[0].id !== dismissedSession()) {
    state = history[0].closeReason === 'velarys' ? 'endedByVelarys' : 'ended';
    text = t.session[state][1](hhmm(history[0].closedAt));
  }
  // Le fil de l'intervention : pour écrire pendant la session, relire après.
  const shown = phase === 'active' ? session : state === 'ended' || state === 'endedByVelarys' ? history[0] : null;
  const thread = $('session-thread');
  thread.hidden = !(shown && shown.ticketId);
  if (shown && shown.ticketId) {
    thread.href = `#/demande/${shown.ticketId}`;
    thread.textContent = phase === 'active' ? t.writeToVelarys : t.seeDetails;
  }
  const dismiss = $('session-dismiss');
  dismiss.hidden = !(state === 'ended' || state === 'endedByVelarys');
  dismiss.dataset.session = dismiss.hidden ? '' : history[0].id;
  card.hidden = !state;
  if (!state) return;
  card.dataset.state = state === 'endedByVelarys' ? 'ended' : state;
  $('session-title').textContent =
    state === 'connected' && session ? t.connectedTitle(session.connectedNow && session.connectedNow.length ? session.connectedNow : session.connectedBy || []) : t.session[state][0];
  $('session-text').textContent = text || (typeof t.session[state][1] === 'string' ? t.session[state][1] : '');
  $('session-stop').hidden = phase !== 'active';
}

const fmtSeconds = new Intl.DateTimeFormat(t.date, { timeStyle: 'medium' });
/** Ce que le relevé montre d'emblée ; « Tout voir » ajoute les actions (l'agent n'envoie rien d'autre). */
const DEFAULT_ACTIVITY = ['page', 'section'];
/** Relevé de chaque session, relu pendant la session, gardé une fois close. */
const activityCache = new Map();
let activityLoading = null;
let showAllActivity = false;

/** La session d'une demande d'intervention : en cours, ou dans l'historique gardé par l'agent. */
function sessionOfTicket(ticketId) {
  if (!intervention) return null;
  if (intervention.session && intervention.session.ticketId === ticketId) return intervention.session;
  return intervention.history.find((s) => s.ticketId === ticketId) || null;
}

const lengthText = (sec) => t.durations[sec] || minutesText(sec * 1000);
const whoText = (s) => (s.connectedBy && s.connectedBy.length ? s.connectedBy.join(lang === 'fr' ? ' et ' : ' and ') : null);

/** Sous une ligne d'intervention : combien de temps l'accès est resté ouvert, et qui s'est connecté. */
function sessionLine(s) {
  if (!s.closedAt) return t.interventionActiveHint;
  return `${minutesText(new Date(s.closedAt) - new Date(s.openedAt))} · ${s.firstConnectedAt ? whoText(s) || t.velarys : t.notConnected}`;
}

/** En tête d'une demande d'intervention : quand, combien de temps, qui, comment elle a fini. */
function renderSessionFacts(s) {
  $('thread-session').hidden = !s;
  if (!s) return;
  const f = t.sessionFacts;
  const who = !s.closedAt
    ? s.connected
      ? t.connectedTitle(s.connectedNow && s.connectedNow.length ? s.connectedNow : s.connectedBy || [])
      : t.session.waiting[0]
    : s.firstConnectedAt
      ? t.connectedAt(hhmm(s.firstConnectedAt), s.connectedBy)
      : t.notConnected;
  const rows = [
    [f.authorized, f.authorizedValue(fmtDate.format(new Date(s.openedAt)), lengthText(s.durationSec))],
    [f.who, who],
    [f.end, s.closedAt ? f.endValue(t.closeReason[s.closeReason] || '', hhmm(s.closedAt)) : f.running(hhmm(s.expiresAt))],
  ];
  $('session-facts').replaceChildren(
    ...rows.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]),
  );
  const cached = activityCache.get(s.id);
  const events = (cached && cached.events) || [];
  const hasMore = events.some((e) => !DEFAULT_ACTIVITY.includes(e.kind));
  $('activity-bar').hidden = !cached || (!cached.error && events.length === 0);
  $('activity-intro').textContent = cached && cached.error ? t.activityError : t.activityIntro;
  const toggle = $('activity-toggle');
  toggle.hidden = !hasMore;
  toggle.textContent = showAllActivity ? t.activityLess : t.activityAll;
  toggle.setAttribute('aria-pressed', String(showAllActivity));
}

/** Relit le relevé d'une session : à chaque passage pendant la session, une fois après sa fin. */
async function loadActivity(s) {
  const cached = activityCache.get(s.id);
  const live = !s.closedAt;
  if (activityLoading === s.id) return;
  if (cached && (live || cached.error ? Date.now() - cached.at < LIVE_MS - 500 : cached.closed)) return;
  activityLoading = s.id;
  try {
    const { events } = await api('GET', `api/intervention/${s.id}/activity`);
    activityCache.set(s.id, { events, at: Date.now(), closed: !live });
  } catch {
    activityCache.set(s.id, { events: cached ? cached.events : null, at: Date.now(), closed: false, error: true });
  } finally {
    activityLoading = null;
  }
  if (openTicketId === s.ticketId) renderThread();
}

$('activity-toggle').addEventListener('click', () => {
  showAllActivity = !showAllActivity;
  renderThread();
});

/** Une ligne du relevé dans le fil : l'heure, le type, ce qui a été ouvert ou fait. */
function activityItem(e) {
  const li = document.createElement('li');
  li.className = `activity activity-${e.kind}`;
  const time = document.createElement('time');
  time.dateTime = e.at;
  time.textContent = fmtSeconds.format(new Date(e.at));
  const kind = document.createElement('span');
  kind.className = 'activity-kind';
  kind.textContent = t.activityKind[e.kind] || e.kind;
  const label = document.createElement('span');
  label.className = 'activity-label';
  label.textContent = e.label;
  li.append(time, kind, label);
  return li;
}

async function refreshIntervention() {
  clearTimeout(interventionTimer);
  try {
    intervention = await api('GET', 'api/intervention');
  } catch {
    intervention = null; // agent plus ancien ou indisponible : la carte reste fermée
  }
  renderSession();
  // Les lignes d'intervention du carnet, et la vue ouverte, portent l'état de leur session.
  renderList();
  if (openTicketId) renderThread();
  const phase = intervention && intervention.phase;
  const delay = phase === 'opening' || phase === 'closing' ? 2000 : phase === 'active' ? 5000 : 60_000;
  interventionTimer = setTimeout(refreshIntervention, delay);
}

function openIntervention() {
  if (!intervention || !intervention.available) return;
  const icon = document.querySelector('#cta-intervention .action-icon svg');
  $('intervention-icon').replaceChildren(...(icon ? [icon.cloneNode(true)] : []));
  const options = $('duration-options');
  options.replaceChildren(
    ...intervention.durations.map((sec, i) => {
      const label = document.createElement('label');
      label.className = 'duration';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'duration';
      input.value = String(sec);
      input.checked = i === 0; // la plus courte par défaut
      const span = document.createElement('span');
      span.textContent = t.durations[sec] || minutesText(sec * 1000);
      label.append(input, span);
      return label;
    }),
  );
  setStatus($('intervention-status'), '');
  $('intervention-note').value = '';
  $('intervention-dialog').showModal();
}

$('cta-intervention').addEventListener('click', openIntervention);

$('intervention-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const checked = document.querySelector('input[name="duration"]:checked');
  if (!checked) return;
  const send = $('intervention-send');
  send.disabled = true;
  send.textContent = t.allowing;
  try {
    const note = $('intervention-note').value.trim();
    if (chars(note) > MAX_CHARS) {
      setStatus($('intervention-status'), t.interventionErrors.note_too_long, 'warn');
      return;
    }
    intervention = await api('POST', 'api/intervention', { durationSec: Number(checked.value), note: note || null });
    $('intervention-dialog').close();
    renderSession();
    refreshIntervention();
    // Le fil de l'intervention apparaît dans « Vos demandes » une fois l'accès ouvert.
    setTimeout(refresh, 8000);
  } catch (error) {
    setStatus($('intervention-status'), t.interventionErrors[error.code] || t.interventionErrors.default, 'warn');
  } finally {
    send.disabled = false;
    send.textContent = t.allow;
  }
});

$('session-stop').addEventListener('click', async () => {
  const btn = $('session-stop');
  btn.disabled = true;
  try {
    intervention = await api('POST', 'api/intervention/close', {});
  } catch {
    /* l'état relu ci-dessous dit ce qu'il en est */
  } finally {
    btn.disabled = false;
    refreshIntervention();
  }
});

// --- Fenêtres ----------------------------------------------------------------------------------

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close(); // clic sur le fond
  });
}
$('new-view').addEventListener('click', () => {
  $('new-dialog').close();
  if (lastSentId) location.hash = `#/demande/${lastSentId}`;
});

for (const btn of document.querySelectorAll('[data-close]')) {
  btn.addEventListener('click', () => btn.closest('dialog').close());
}

route();
refreshState();
refresh();
refreshIntervention();
// Toutes les minutes : nouvelles réponses, et les « il y a 5 min » qui vieillissent.
setInterval(refresh, 60_000);
