"use client";

import { useState } from "react";
import { archiverFicheAction, desarchiverFicheAction } from "@/app/actions";

/**
 * Archivage d'une fiche (réservé à l'administrateur). Les fiches ne sont
 * jamais supprimées : archivées, elles quittent le registre principal et
 * restent consultables dans l'onglet « Archivées ».
 */
export function BoutonArchiver({
  id,
  numero,
  archivee,
}: {
  id: string;
  numero: string;
  archivee: boolean;
}) {
  const [confirmer, setConfirmer] = useState(false);

  if (archivee) {
    return (
      <form action={desarchiverFicheAction}>
        <input type="hidden" name="id" value={id} />
        <button
          type="submit"
          className="rounded-full bg-ink/[0.05] px-4 py-3 text-[0.82rem] font-medium text-ink transition-all duration-500 ease-mass hover:bg-ink/[0.09] active:scale-[0.97]"
        >
          Désarchiver
        </button>
      </form>
    );
  }

  if (!confirmer) {
    return (
      <button
        type="button"
        onClick={() => setConfirmer(true)}
        className="rounded-full px-4 py-3 text-[0.82rem] text-ink-faint transition-all duration-500 ease-mass hover:bg-ink/[0.06] hover:text-ink active:scale-[0.97]"
      >
        Archiver
      </button>
    );
  }

  return (
    <form
      action={archiverFicheAction}
      className="flex flex-wrap items-center gap-2 rounded-2xl bg-ink/[0.04] p-3 ring-1 ring-ink/[0.06]"
    >
      <input type="hidden" name="id" value={id} />
      <span className="text-[0.8rem] text-ink">
        Archiver <strong className="font-mono">{numero}</strong> ?
      </span>
      <button
        type="submit"
        className="rounded-full bg-ink px-4 py-2 text-[0.78rem] font-medium text-white transition-all duration-500 ease-mass hover:bg-navy-deep active:scale-[0.97]"
      >
        Oui, archiver
      </button>
      <button
        type="button"
        onClick={() => setConfirmer(false)}
        className="rounded-full px-3 py-2 text-[0.78rem] text-ink-soft transition-all duration-500 ease-mass hover:bg-ink/5 hover:text-ink"
      >
        Annuler
      </button>
    </form>
  );
}
