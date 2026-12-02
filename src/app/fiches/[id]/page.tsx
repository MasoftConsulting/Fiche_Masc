import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FicheFormulaire } from "@/components/fiche-formulaire";
import { Reveler } from "@/components/reveler";
import { PuceArchivee, PuceStatut } from "@/components/statut";
import { ficheImprimable } from "@/lib/types";
import { lireFiche, historiqueParClient } from "@/lib/fiches";
import { listerClients } from "@/lib/clients";
import { listerEquipements } from "@/lib/equipements";
import { listerContacts } from "@/lib/contacts";
import { listerTechniciens } from "@/lib/techniciens";
import { lireSession } from "@/lib/session";
import { formaterDateHeure } from "@/lib/format";
import { BoutonArchiver } from "./bouton-archiver";
import { ScanFiche } from "./scan-fiche";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type Search = Promise<{
  enregistre?: string;
  scan?: string;
  "scan-retire"?: string;
  desarchivee?: string;
  erreur?: string;
}>;

const MESSAGES_ERREUR: Record<string, string> = {
  config: "Action impossible : Supabase n'est pas configuré.",
  scan: "Le retrait du scan a échoué. Réessayez.",
  archive: "L'archivage a échoué. Réessayez.",
};

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { id } = await params;
  const fiche = await lireFiche(id);
  if (!fiche) return { title: "Fiche introuvable" };
  return {
    title: `${fiche.numero} · ${fiche.societe ?? "Sans société"}`,
    description: `Fiche d'intervention ${fiche.numero}`,
  };
}

export default async function PageFiche({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const session = await lireSession();
  if (!session) redirect("/connexion");

  const { id } = await params;
  const sp = await searchParams;
  const { enregistre, desarchivee, erreur } = sp;
  const scanAjoute = sp.scan;
  const scanRetire = sp["scan-retire"];

  const [fiche, clients, equipements, contacts, techniciens] = await Promise.all([
    lireFiche(id),
    listerClients(),
    listerEquipements(),
    listerContacts(),
    listerTechniciens(),
  ]);

  if (!fiche) notFound();
  if (session.role !== "admin" && fiche.technicien_id !== session.id) notFound();

  const admin = session.role === "admin";

  // Signée par le client, la fiche fait foi : lecture seule, sauf pour
  // l'administrateur. Scannée (réussie) ou archivée : lecture seule pour
  // tout le monde, administrateur compris.
  const signee = fiche.statut === "signee";
  const scannee = fiche.statut === "reussie";
  const verrouillee = fiche.archivee || scannee || (signee && !admin);
  const imprimable = ficheImprimable(fiche);

  // Historique par client, comme pour la création. On exclut la fiche en cours
  // d'édition de son propre historique.
  const historique = await historiqueParClient(
    clients.map((c) => c.id),
    6, // 6 pour compenser l'exclusion de la fiche courante
  );
  for (const [clientId, liste] of Object.entries(historique)) {
    historique[clientId] = liste.filter((f) => f.id !== fiche.id).slice(0, 5);
  }

  return (
    <div className="space-y-8">
      <Reveler>
        <header className="pt-8 md:pt-14">
          <Link
            href={fiche.archivee ? "/fiches?vue=archives" : "/fiches"}
            aria-label="Retour à la liste des fiches"
            className="inline-flex items-center gap-2 text-[0.8rem] text-ink-soft transition-colors duration-500 ease-mass hover:text-ink"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9.5 3.5 5 8l4.5 4.5" />
            </svg>
            {fiche.archivee ? "Fiches archivées" : "Toutes les fiches"}
          </Link>

          <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-[0.78rem] tracking-[0.06em] text-brand">
                  {fiche.numero}
                </span>
                <PuceStatut statut={fiche.statut} />
                {fiche.archivee && <PuceArchivee />}
              </div>
              <h1 className="mt-3 font-display text-[2.3rem] leading-[0.98] font-semibold tracking-[-0.045em] sm:text-[3rem]">
                {fiche.societe ?? "Société non renseignée"}
              </h1>
              <p className="mt-2 text-[0.8rem] text-ink-faint">
                Dernière modification · {formaterDateHeure(fiche.updated_at)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {imprimable && (
              <Link
                href={`/impression/${fiche.id}`}
                target="_blank"
                className="group flex items-center gap-3 rounded-full bg-ink py-2 pr-2 pl-5 text-[0.88rem] font-medium text-white shadow-flottant transition-all duration-500 ease-mass hover:bg-navy-deep active:scale-[0.98]"
              >
                <span>Imprimer</span>
                <span className="grid h-8 w-8 place-items-center rounded-full bg-white/12 transition-all duration-500 ease-mass group-hover:translate-x-1 group-hover:-translate-y-[1px] group-hover:scale-105">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4.5 6V2.5h7V6M4.5 12H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-1.5M4.5 10h7v3.5h-7z" />
                  </svg>
                </span>
              </Link>
              )}

              {admin && (
                <BoutonArchiver
                  id={fiche.id}
                  numero={fiche.numero}
                  archivee={fiche.archivee}
                />
              )}
            </div>
          </div>
        </header>
      </Reveler>

      {enregistre && (
        <p className="rounded-2xl bg-jade/10 px-5 py-3.5 text-[0.85rem] text-jade">
          Fiche enregistrée.
        </p>
      )}

      {scanAjoute && (
        <p className="rounded-2xl bg-navy/10 px-5 py-3.5 text-[0.85rem] text-navy">
          Scan associé. La fiche est désormais « Réussie » : elle n&apos;est
          plus modifiable ni imprimable.
        </p>
      )}

      {scanRetire && (
        <p className="rounded-2xl bg-amber/10 px-5 py-3.5 text-[0.85rem] text-amber">
          Scan retiré. La fiche a retrouvé son statut précédent.
        </p>
      )}

      {desarchivee && (
        <p className="rounded-2xl bg-jade/10 px-5 py-3.5 text-[0.85rem] text-jade">
          Fiche désarchivée : elle est de retour dans le registre.
        </p>
      )}

      {fiche.archivee && (
        <p className="rounded-2xl bg-ink/[0.05] px-5 py-3.5 text-[0.85rem] text-ink-soft">
          Fiche archivée
          {fiche.archivee_le ? ` le ${formaterDateHeure(fiche.archivee_le)}` : ""} —
          consultation uniquement.
        </p>
      )}

      {erreur && MESSAGES_ERREUR[erreur] && (
        <p className="rounded-2xl bg-rouille/10 px-5 py-3.5 text-[0.85rem] text-rouille">
          {MESSAGES_ERREUR[erreur]}
        </p>
      )}

      {signee && !fiche.archivee && (
        <p className="rounded-2xl bg-ink/[0.04] px-5 py-3.5 text-[0.85rem] text-ink-soft">
          {verrouillee
            ? "Fiche signée par le client : elle n'est plus modifiable. Contactez un administrateur pour toute correction."
            : "Fiche signée par le client. En tant qu'administrateur, vous pouvez encore la modifier ; chaque modification est tracée dans le journal."}
        </p>
      )}

      <Reveler delai={60}>
        <ScanFiche
          id={fiche.id}
          numero={fiche.numero}
          scan={
            fiche.scan_chemin
              ? {
                  nom: fiche.scan_nom,
                  taille: fiche.scan_taille,
                  ajouteLe: fiche.scan_ajoute_le,
                }
              : null
          }
          peutAssocier={!fiche.archivee}
          admin={admin}
        />
      </Reveler>

      <Reveler delai={90}>
        <FicheFormulaire
          fiche={fiche}
          techniciens={techniciens
            .filter((t) => t.actif)
            .map((t) => ({ id: t.id, nom: t.nom }))}
          technicienParDefaut={session.id}
          peutAttribuer={session.role === "admin"}
          clients={clients}
          equipements={equipements}
          contacts={contacts}
          historique={historique}
          verrouillee={verrouillee}
          imprimable={imprimable}
          sectionsReservees={!admin}
          messageVerrou={
            fiche.archivee
              ? "Fiche archivée — consultation uniquement."
              : scannee
                ? "Scan associé — la fiche n'est plus modifiable ni imprimable."
                : undefined
          }
        />
      </Reveler>
    </div>
  );
}