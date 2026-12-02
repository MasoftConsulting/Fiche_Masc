"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  associerScanAction,
  retirerScanAction,
  type EtatFormulaire,
} from "@/app/actions";

const TAILLE_MAX = 4 * 1024 * 1024;
const ACCEPTES = "application/pdf,image/jpeg,image/png,image/webp";

function taille(octets: number | null) {
  if (!octets) return "";
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}

/**
 * Association du scan de la fiche papier.
 *
 * Une fois le scan associé, la fiche passe au statut « réussie » : elle n'est
 * plus modifiable ni imprimable. Seul l'administrateur peut retirer un scan
 * envoyé par erreur.
 */
export function ScanFiche({
  id,
  numero,
  scan,
  peutAssocier,
  admin,
}: {
  id: string;
  numero: string;
  scan: { nom: string | null; taille: number | null; ajouteLe: string | null } | null;
  peutAssocier: boolean;
  admin: boolean;
}) {
  const [etat, action] = useActionState<EtatFormulaire, FormData>(associerScanAction, {});
  const [fichier, setFichier] = useState<File | null>(null);
  const [erreurLocale, setErreurLocale] = useState<string | null>(null);
  const [confirmerRetrait, setConfirmerRetrait] = useState(false);

  if (scan) {
    return (
      <section className="rounded-2xl bg-navy/[0.06] px-5 py-4 ring-1 ring-navy/15">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy/15 text-navy">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13M6 9.5l1.5 1.5 3-3" />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-[0.88rem] font-medium text-navy">
                Fiche scannée associée — intervention réussie
              </p>
              <p className="mt-0.5 truncate text-[0.75rem] text-ink-soft">
                {scan.nom ?? "scan"}
                {scan.taille ? ` · ${taille(scan.taille)}` : ""}
                {scan.ajouteLe
                  ? ` · ajouté le ${new Date(scan.ajouteLe).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`
                  : ""}
              </p>
              <p className="mt-1 text-[0.72rem] text-ink-faint">
                La fiche n&apos;est plus modifiable ni imprimable : le document scanné fait foi.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/fiches/${id}/scan`}
              target="_blank"
              rel="noopener"
              className="rounded-full bg-navy px-5 py-2.5 text-[0.82rem] font-medium text-white transition-all duration-500 ease-mass hover:bg-navy-deep active:scale-[0.97]"
            >
              Voir le scan
            </a>

            {admin && !confirmerRetrait && (
              <button
                type="button"
                onClick={() => setConfirmerRetrait(true)}
                className="rounded-full px-4 py-2.5 text-[0.8rem] text-ink-faint transition-all duration-500 ease-mass hover:bg-rouille/10 hover:text-rouille"
              >
                Retirer le scan
              </button>
            )}
          </div>
        </div>

        {admin && confirmerRetrait && (
          <form action={retirerScanAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-navy/10 pt-4">
            <input type="hidden" name="id" value={id} />
            <p className="mr-2 text-[0.8rem] text-ink">
              Retirer le scan de <strong className="font-mono">{numero}</strong> ? La fiche
              retrouvera son statut précédent (signée ou brouillon).
            </p>
            <button
              type="submit"
              className="rounded-full bg-rouille px-4 py-2 text-[0.78rem] font-medium text-white transition-all duration-500 ease-mass hover:bg-rouille/90 active:scale-[0.97]"
            >
              Oui, retirer
            </button>
            <button
              type="button"
              onClick={() => setConfirmerRetrait(false)}
              className="rounded-full px-3 py-2 text-[0.78rem] text-ink-soft transition-all duration-500 ease-mass hover:bg-ink/5 hover:text-ink"
            >
              Annuler
            </button>
          </form>
        )}
      </section>
    );
  }

  if (!peutAssocier) return null;

  const choisir = (f: File | null) => {
    setErreurLocale(null);
    if (f && f.size > TAILLE_MAX) {
      setErreurLocale("Le fichier dépasse 4 Mo. Réduisez la résolution du scan.");
      setFichier(null);
      return;
    }
    setFichier(f);
  };

  const erreur = erreurLocale ?? etat.erreur;

  return (
    <section className="rounded-2xl bg-white/60 px-5 py-4 ring-1 ring-ink/[0.06]">
      <form action={action} className="space-y-3">
        <input type="hidden" name="id" value={id} />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[0.88rem] font-medium text-ink">Associer la fiche scannée</p>
            <p className="mt-0.5 text-[0.75rem] leading-relaxed text-ink-soft">
              PDF ou photo de la fiche papier signée (4 Mo max). Une fois associée, la
              fiche passe à « Réussie » et n&apos;est plus modifiable ni imprimable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer rounded-full bg-ink/[0.05] px-5 py-2.5 text-[0.82rem] font-medium text-ink transition-all duration-500 ease-mass hover:bg-ink/[0.09]">
              {fichier ? "Changer de fichier" : "Choisir un fichier"}
              <input
                type="file"
                name="scan"
                accept={ACCEPTES}
                className="sr-only"
                onChange={(e) => choisir(e.target.files?.[0] ?? null)}
              />
            </label>
            <BoutonEnvoyer actif={Boolean(fichier) && !erreurLocale} />
          </div>
        </div>

        {fichier && !erreurLocale && (
          <p className="text-[0.75rem] text-ink-soft">
            {fichier.name} · {taille(fichier.size)}
          </p>
        )}
        {erreur && (
          <p className="rounded-xl bg-rouille/10 px-4 py-2.5 text-[0.8rem] text-rouille">{erreur}</p>
        )}
      </form>
    </section>
  );
}

function BoutonEnvoyer({ actif }: { actif: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={!actif || pending}
      className="rounded-full bg-ink px-5 py-2.5 text-[0.82rem] font-medium text-white transition-all duration-500 ease-mass hover:bg-navy-deep active:scale-[0.97] disabled:opacity-40"
    >
      {pending ? "Envoi…" : "Associer le scan"}
    </button>
  );
}
