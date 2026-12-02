"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { deconnexionInactivite, maintenirSession } from "@/app/actions";
import { DELAI_INACTIVITE_MS } from "@/lib/inactivite";

/**
 * Déconnecte l'utilisateur après 30 minutes sans activité.
 *
 * - L'horodatage de la dernière activité est partagé entre onglets via
 *   localStorage : travailler dans un onglet garde les autres connectés.
 * - Tant que l'utilisateur interagit, un signal de présence est envoyé au
 *   serveur au plus toutes les 5 minutes : le proxy prolonge alors le cookie,
 *   même si la page ne change pas (saisie d'un long formulaire).
 * - Au retour sur un onglet resté en arrière-plan (ou d'un ordinateur en
 *   veille), la vérification est immédiate.
 *
 * Côté serveur, le jeton expire de toute façon 30 minutes après la dernière
 * requête : fermer le navigateur ne laisse pas de session ouverte.
 */

const CLE = "masc_derniere_activite";
const INTERVALLE_VERIFICATION = 20_000;
const INTERVALLE_SIGNAL = 5 * 60_000;

const EVENEMENTS = ["pointerdown", "keydown", "scroll", "touchstart", "mousemove", "wheel"] as const;

function lire(): number {
  const v = Number(window.localStorage.getItem(CLE));
  return Number.isFinite(v) && v > 0 ? v : Date.now();
}

export function SurveillanceInactivite() {
  const router = useRouter();
  const dernierSignal = useRef(0);
  const deconnexionEnCours = useRef(false);

  useEffect(() => {
    let derniereEcriture = 0;
    dernierSignal.current = Date.now();
    const versConnexion = () => router.replace("/connexion?inactif=1");
    window.localStorage.setItem(CLE, String(Date.now()));

    const deconnecter = () => {
      if (deconnexionEnCours.current) return;
      deconnexionEnCours.current = true;
      window.localStorage.removeItem(CLE);
      deconnexionInactivite().catch(versConnexion);
    };

    const verifier = () => {
      if (Date.now() - lire() >= DELAI_INACTIVITE_MS) deconnecter();
    };

    const activite = () => {
      const maintenant = Date.now();
      // Si le délai est déjà dépassé (retour de veille), on ne « ressuscite »
      // pas la session par un simple mouvement de souris.
      if (maintenant - lire() >= DELAI_INACTIVITE_MS) {
        deconnecter();
        return;
      }
      if (maintenant - derniereEcriture > 1000) {
        derniereEcriture = maintenant;
        window.localStorage.setItem(CLE, String(maintenant));
      }
      if (maintenant - dernierSignal.current > INTERVALLE_SIGNAL) {
        dernierSignal.current = maintenant;
        maintenirSession()
          .then((valide) => {
            if (!valide) versConnexion();
          })
          .catch(() => {});
      }
    };

    const visibilite = () => {
      if (document.visibilityState === "visible") verifier();
    };

    // Un autre onglet a été déconnecté : on suit.
    const stockage = (e: StorageEvent) => {
      if (e.key === CLE && e.newValue === null) versConnexion();
    };

    for (const e of EVENEMENTS) window.addEventListener(e, activite, { passive: true });
    document.addEventListener("visibilitychange", visibilite);
    window.addEventListener("storage", stockage);
    const minuterie = window.setInterval(verifier, INTERVALLE_VERIFICATION);

    return () => {
      for (const e of EVENEMENTS) window.removeEventListener(e, activite);
      document.removeEventListener("visibilitychange", visibilite);
      window.removeEventListener("storage", stockage);
      window.clearInterval(minuterie);
    };
  }, [router]);

  return null;
}
