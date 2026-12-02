import type { Resultat, Statut } from "@/lib/types";

const STYLES_STATUT: Record<Statut, [string, string, string]> = {
  brouillon: ["bg-amber/10 text-amber", "bg-amber", "Brouillon"],
  signee: ["bg-jade/10 text-jade", "bg-jade", "Signée"],
  reussie: ["bg-navy/10 text-navy", "bg-navy", "Réussie · scannée"],
};

export function PuceStatut({ statut }: { statut: Statut }) {
  const [classe, point, label] = STYLES_STATUT[statut] ?? STYLES_STATUT.brouillon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.65rem] font-medium tracking-[0.04em] ${classe}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${point}`} />
      {label}
    </span>
  );
}

export function PuceArchivee() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-ink/[0.06] px-2.5 py-1 text-[0.65rem] font-medium tracking-[0.04em] text-ink-soft">
      <span className="h-1.5 w-1.5 rounded-full bg-ink-faint" />
      Archivée
    </span>
  );
}

export function PuceResultat({ resultat }: { resultat: Resultat | null }) {
  if (!resultat) return null;

  const styles: Record<Resultat, [string, string]> = {
    reussie: ["text-jade ring-jade/30", "Intervention réussie"],
    partielle: ["text-amber ring-amber/30", "Intervention partielle"],
    non_resolue: ["text-rouille ring-rouille/30", "Intervention non résolue"],
  };
  const [classe, label] = styles[resultat];

  // Résultat saisi par le technicien (section 6), à ne pas confondre avec le
  // statut de la fiche : puce en contour, sans fond, pour bien les distinguer.
  return (
    <span
      title="Résultat de l'intervention (section 6)"
      className={`rounded-full px-2.5 py-1 text-[0.65rem] font-medium ring-1 ${classe}`}
    >
      {label}
    </span>
  );
}
