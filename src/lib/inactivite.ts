/**
 * Déconnexion automatique après une période sans activité.
 *
 * Partagé entre le serveur (durée du jeton), le proxy (prolongation à chaque
 * requête) et le navigateur (surveillance de l'activité) : aucun import
 * serveur ici.
 */
export const DELAI_INACTIVITE_MINUTES = 30;
export const DELAI_INACTIVITE_MS = DELAI_INACTIVITE_MINUTES * 60 * 1000;

/** Nom du cookie de session (lu par le proxy, écrit par lib/session). */
export const COOKIE_SESSION = "masc_fiche";
