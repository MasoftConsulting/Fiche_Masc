"use server";
// ⚠️ FICHIER : src/app/actions.ts — fiches + auth (connexion MFA, enregistrerFiche)

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase";
import { lireFiche, prochainNumero } from "@/lib/fiches";
import { ficheVerrouillee, type Fiche } from "@/lib/types";
import { televerserScan, supprimerFichierScan } from "@/lib/scans";
import { authentifierParCode } from "@/lib/techniciens";
import {
  estCodeAdmin,
  fermerSession,
  lireSession,
  ouvrirSession,
  sessionConfiguree,
  ouvrirSessionEnAttente,
  lireSessionEnAttente,
  fermerSessionEnAttente,
} from "@/lib/session";
import { envoyerCodeMfa, verifierCodeMfa } from "@/lib/mfa";
import { journaliser, ACTIONS } from "@/lib/journal";
import { TESTS_EFFECTUES, TYPES_INTERVENTION, type Resultat } from "@/lib/types";

const TABLE = "fiches_intervention";

export type EtatFormulaire = { erreur?: string; message?: string };

/* ------------------------------------------------------------------ accès */

export async function connexion(
  _etat: EtatFormulaire,
  formData: FormData,
): Promise<EtatFormulaire> {
  if (!sessionConfiguree()) {
    return {
      erreur: "Accès non configuré : renseignez CODE_ADMIN et SESSION_SECRET dans .env.local.",
    };
  }

  const code = String(formData.get("code") ?? "").trim();
  if (!code) return { erreur: "Saisissez votre code d'accès." };

  let porteur: {
    id: string | null;
    technicien: string;
    role: "technicien" | "admin";
    email: string | null;
  };

  if (estCodeAdmin(code)) {
    porteur = {
      id: null,
      technicien: "Administrateur",
      role: "admin",
      email: process.env.ADMIN_EMAIL ?? null,
    };
  } else {
    const technicien = await authentifierParCode(code);
    if (!technicien) {
      return { erreur: "Code d'accès inconnu, désactivé ou expiré." };
    }
    porteur = {
      id: technicien.id,
      technicien: technicien.nom,
      role: technicien.role,
      email: technicien.email,
    };
  }

  if (!porteur.email) {
    return {
      erreur:
        "Aucune adresse email associée à ce compte. Contactez l'administrateur.",
    };
  }

  const envoi = await envoyerCodeMfa(porteur.id, porteur.email);
  if ("erreur" in envoi) return { erreur: envoi.erreur };

  await ouvrirSessionEnAttente({
    id: porteur.id,
    technicien: porteur.technicien,
    role: porteur.role,
    email: porteur.email,
  });

  redirect("/verification");
}

export async function verifierCodeAction(
  _etat: EtatFormulaire,
  formData: FormData,
): Promise<EtatFormulaire> {
  const enAttente = await lireSessionEnAttente();
  if (!enAttente) {
    redirect("/connexion?expire=1");
  }

  const code = String(formData.get("code") ?? "").trim();
  if (!code) return { erreur: "Saisissez le code à 6 chiffres." };

  const resultat = await verifierCodeMfa(enAttente.id, code);
  if ("erreur" in resultat) return { erreur: resultat.erreur };

  const session = {
    id: enAttente.id,
    technicien: enAttente.technicien,
    role: enAttente.role,
  };
  await ouvrirSession(session);
  await fermerSessionEnAttente();

  await journaliser(session, ACTIONS.SESSION_CONNEXION, {
    details: {
      role: enAttente.role,
      mfa: true,
      origine: enAttente.id ? "technicien" : "code_amorcage",
    },
  });

  const suite = String(formData.get("suite") ?? "/fiches");
  redirect(suite.startsWith("/") && !suite.startsWith("//") ? suite : "/fiches");
}

export async function renvoyerCodeAction() {
  const enAttente = await lireSessionEnAttente();
  if (!enAttente) redirect("/connexion?expire=1");

  const envoi = await envoyerCodeMfa(enAttente.id, enAttente.email);
  if ("erreur" in envoi) {
    redirect("/verification?erreur=envoi");
  }

  redirect("/verification?renvoye=1");
}

export async function deconnexion() {
  const session = await lireSession();
  if (session) {
    await journaliser(session, ACTIONS.SESSION_DECONNEXION);
  }
  await fermerSession();
  redirect("/connexion");
}

/**
 * Déconnexion automatique après 30 minutes d'inactivité, déclenchée par le
 * navigateur. Le serveur ne fait pas confiance à ce seul appel : le jeton de
 * session expire de lui-même au bout de 30 minutes sans requête.
 */
export async function deconnexionInactivite() {
  const session = await lireSession();
  if (session) {
    await journaliser(session, ACTIONS.SESSION_INACTIVITE);
  }
  await fermerSession();
  redirect("/connexion?inactif=1");
}

/**
 * Signal de présence : l'utilisateur est actif sur la page sans naviguer
 * (saisie d'un long formulaire, par exemple). La requête traverse le proxy,
 * qui prolonge le cookie de session de 30 minutes.
 */
export async function maintenirSession(): Promise<boolean> {
  return (await lireSession()) !== null;
}

/* ----------------------------------------------------------------- fiches */

function texte(formData: FormData, cle: string): string | null {
  const valeur = String(formData.get(cle) ?? "").trim();
  return valeur.length > 0 ? valeur : null;
}

function coches(formData: FormData, prefixe: string, cles: readonly string[]): string[] {
  return cles.filter((cle) => formData.get(`${prefixe}_${cle}`) === "on");
}

function signature(formData: FormData, cle: string): string | null {
  const valeur = String(formData.get(cle) ?? "");
  if (!valeur.startsWith("data:image/png;base64,")) return null;
  if (valeur.length > 2_000_000) return null;
  return valeur;
}

function champsModifies(
  avant: Fiche,
  valeurs: Record<string, unknown>,
): string[] {
  const suivis: (keyof Fiche)[] = [
    "societe",
    "adresse",
    "contact",
    "telephone",
    "email",
    "date_intervention",
    "heure_arrivee",
    "heure_depart",
    "facturable",
    "marque_modele",
    "numero_serie",
    "adresse_ip",
    "localisation",
    "compteur_nb",
    "compteur_couleur",
    "detail",
    "resultat",
    "commentaires",
    "recommandations",
    "client_nom",
    "client_fonction",
    "client_id",
    "equipement_id",
    "technicien_id",
  ];

  const modifies: string[] = [];
  for (const cle of suivis) {
    const a = (avant[cle] ?? null) as unknown;
    const b = (valeurs[cle as string] ?? null) as unknown;
    if (a !== b) modifies.push(cle as string);
  }

  if (JSON.stringify(avant.types ?? []) !== JSON.stringify(valeurs.types ?? [])) {
    modifies.push("types");
  }
  if (JSON.stringify(avant.tests ?? []) !== JSON.stringify(valeurs.tests ?? [])) {
    modifies.push("tests");
  }

  return modifies;
}

const CHAMPS_VERROUILLES_TECHNICIEN: (keyof Fiche)[] = [
  "societe",
  "adresse",
  "contact",
  "telephone",
  "email",
  "client_id",
  "equipement_id",
  "marque_modele",
  "numero_serie",
  "adresse_ip",
  "localisation",
  "technicien_id",
  "technicien",
];

function champsVerrouillesModifies(
  avant: Fiche,
  valeurs: Record<string, unknown>,
  sessionRole: string,
): string[] {
  if (sessionRole === "admin") return [];

  const modifies: string[] = [];
  for (const cle of CHAMPS_VERROUILLES_TECHNICIEN) {
    const a = (avant[cle] ?? null) as unknown;
    const b = (valeurs[cle as string] ?? null) as unknown;
    if (a !== b) modifies.push(cle as string);
  }
  return modifies;
}

export async function enregistrerFiche(
  _etat: EtatFormulaire,
  formData: FormData,
): Promise<EtatFormulaire> {
  const session = await lireSession();
  if (!session) return { erreur: "Session expirée. Reconnectez-vous." };

  const supabase = createAdminClient();
  if (!supabase) {
    return { erreur: "Supabase n'est pas configuré (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)." };
  }

  const id = texte(formData, "id");
  const societe = texte(formData, "societe");
  if (!societe) return { erreur: "La société est obligatoire." };

  const ficheExistante = id ? await lireFiche(id) : null;

  if (id && !ficheExistante) return { erreur: "Fiche introuvable." };

  if (id && ficheExistante && ficheVerrouillee(ficheExistante)) {
    return {
      erreur: ficheExistante.archivee
        ? "Cette fiche est archivée et ne peut plus être modifiée."
        : ficheExistante.statut === "reussie"
          ? "Le scan de cette fiche a été associé : elle ne peut plus être modifiée."
          : "Cette fiche est signée et ne peut plus être modifiée. Demandez à un administrateur de la rouvrir pour correction.",
    };
  }

  if (
    id &&
    ficheExistante &&
    session.role !== "admin" &&
    ficheExistante.technicien_id !== session.id
  ) {
    return { erreur: "Cette fiche appartient à un autre technicien." };
  }

  if (id && ficheExistante && session.role !== "admin") {
    const technicienSoumis = texte(formData, "technicien_id");
    if (technicienSoumis && technicienSoumis !== ficheExistante.technicien_id) {
      return {
        erreur: "Seul l'administrateur peut modifier l'affectation.",
      };
    }
  }

  const resultat = texte(formData, "resultat") as Resultat | null;
  const signatureClient = signature(formData, "signature_client");
  const signatureTechnicien = signature(formData, "signature_technicien");

  const statut = signatureClient ? "signee" : "brouillon";

  const technicienIdFinal =
    texte(formData, "technicien_id") ?? session.id ?? null;

  const valeurs = {
    client_id: texte(formData, "client_id"),
    equipement_id: texte(formData, "equipement_id"),

    date_intervention: texte(formData, "date_intervention"),
    heure_arrivee: texte(formData, "heure_arrivee"),
    heure_depart: texte(formData, "heure_depart"),
    facturable: texte(formData, "facturable"),

    societe,
    adresse: texte(formData, "adresse"),
    contact: texte(formData, "contact"),
    telephone: texte(formData, "telephone"),
    email: texte(formData, "email"),
    technicien: texte(formData, "technicien") ?? session.technicien,
    technicien_id: technicienIdFinal,

    types: coches(formData, "type", TYPES_INTERVENTION.map((t) => t.cle)),
    type_autre: texte(formData, "type_autre"),

    marque_modele: texte(formData, "marque_modele"),
    numero_serie: texte(formData, "numero_serie"),
    adresse_ip: texte(formData, "adresse_ip"),
    localisation: texte(formData, "localisation"),

    compteur_nb: texte(formData, "compteur_nb"),
    compteur_nb_valide: formData.get("compteur_nb_valide") === "on",
    compteur_couleur: texte(formData, "compteur_couleur"),
    compteur_couleur_valide: formData.get("compteur_couleur_valide") === "on",

    detail: texte(formData, "detail"),

    resultat,
    commentaires: texte(formData, "commentaires"),

    tests: coches(formData, "test", TESTS_EFFECTUES.map((t) => t.cle)),
    tests_autres: texte(formData, "tests_autres"),

    recommandations: texte(formData, "recommandations"),

    client_nom: texte(formData, "client_nom"),
    client_fonction: texte(formData, "client_fonction"),
    signature_client: signatureClient,
    signature_technicien: signatureTechnicien,

    statut,
  };

  if (id && ficheExistante && session.role !== "admin") {
    const champsInterdits = champsVerrouillesModifies(
      ficheExistante,
      valeurs as Record<string, unknown>,
      session.role,
    );
    if (champsInterdits.length > 0) {
      return {
        erreur: `Champ réservé à l'administrateur : ${champsInterdits.join(", ")}.`,
      };
    }
  }

  let identifiant = id;

  if (id) {
    const { error } = await supabase.from(TABLE).update(valeurs).eq("id", id);
    if (error) return { erreur: `Enregistrement impossible : ${error.message}` };
  } else {
    const numero = texte(formData, "numero") ?? (await prochainNumero());
    const { data, error } = await supabase
      .from(TABLE)
      .insert({ ...valeurs, numero })
      .select("id")
      .single();

    if (error) {
      if (error.code === "23505") {
        return { erreur: "Ce numéro de fiche existe déjà. Rechargez la page pour obtenir le suivant." };
      }
      return { erreur: `Création impossible : ${error.message}` };
    }
    identifiant = (data as { id: string }).id;

    await journaliser(session, ACTIONS.FICHE_CREATION, {
      tableCible: TABLE,
      ligneId: identifiant ?? undefined,
      details: {
        numero,
        societe: valeurs.societe,
        technicien_id: valeurs.technicien_id,
      },
    });

    if (statut === "signee") {
      await journaliser(session, ACTIONS.FICHE_SIGNATURE, {
        tableCible: TABLE,
        ligneId: identifiant ?? undefined,
        details: { numero, client_nom: valeurs.client_nom },
      });
    }
  }

  if (id && ficheExistante) {
    const vientEtreSignee =
      ficheExistante.statut !== "signee" && statut === "signee";

    if (vientEtreSignee) {
      await journaliser(session, ACTIONS.FICHE_SIGNATURE, {
        tableCible: TABLE,
        ligneId: id,
        details: { numero: ficheExistante.numero, client_nom: valeurs.client_nom },
      });
    }

    const modifies = champsModifies(ficheExistante, valeurs);
    if (modifies.length > 0) {
      await journaliser(session, ACTIONS.FICHE_MODIFICATION, {
        tableCible: TABLE,
        ligneId: id,
        details: { numero: ficheExistante.numero, champs: modifies },
      });
    }
  }

  revalidatePath("/fiches");
  revalidatePath("/admin");
  if (identifiant) revalidatePath(`/fiches/${identifiant}`);
  redirect(`/fiches/${identifiant}?enregistre=1`);
}

/* ------------------------------------------------ réouverture admin */

export async function rouvrirFicheAction(formData: FormData) {
  const session = await lireSession();
  if (!session || session.role !== "admin") redirect("/fiches?erreur=droits");

  const id = String(formData.get("id") ?? "");
  const motif = String(formData.get("motif") ?? "").trim();
  if (!id) redirect("/fiches");

  const fiche = await lireFiche(id);
  if (!fiche) redirect("/fiches");
  if (fiche.statut !== "signee") {
    redirect(`/fiches/${id}?erreur=deja-ouvert`);
  }

  const supabase = createAdminClient();
  if (!supabase) redirect(`/fiches/${id}?erreur=config`);

  const { error } = await supabase
    .from(TABLE)
    .update({
      statut: "brouillon",
      signature_client: null,
      signature_technicien: null,
    })
    .eq("id", id);

  if (error) redirect(`/fiches/${id}?erreur=rouvrir`);

  await journaliser(session, ACTIONS.FICHE_REOUVERTURE, {
    tableCible: TABLE,
    ligneId: id,
    details: {
      numero: fiche.numero,
      societe: fiche.societe,
      motif: motif || null,
    },
  });

  revalidatePath("/fiches");
  revalidatePath("/admin");
  revalidatePath(`/fiches/${id}`);
  redirect(`/fiches/${id}?rouverte=1`);
}

/* ------------------------------------------------------------------ scan */

/** Droits sur une fiche : l'administrateur, ou le technicien auteur. */
function peutAgirSur(
  session: { id: string | null; role: string },
  fiche: Fiche,
) {
  return session.role === "admin" || fiche.technicien_id === session.id;
}

/**
 * Associe le scan de la fiche papier. La fiche passe au statut « réussie » :
 * elle n'est plus modifiable ni imprimable.
 */
export async function associerScanAction(
  _etat: EtatFormulaire,
  formData: FormData,
): Promise<EtatFormulaire> {
  const session = await lireSession();
  if (!session) return { erreur: "Session expirée. Reconnectez-vous." };

  const id = String(formData.get("id") ?? "");
  const fiche = id ? await lireFiche(id) : null;
  if (!fiche || !peutAgirSur(session, fiche)) return { erreur: "Fiche introuvable." };
  if (fiche.archivee) return { erreur: "Cette fiche est archivée." };
  if (fiche.statut === "reussie" || fiche.scan_chemin) {
    return { erreur: "Un scan est déjà associé à cette fiche." };
  }

  const fichier = formData.get("scan");
  if (!(fichier instanceof File) || fichier.size === 0) {
    return { erreur: "Choisissez le fichier scanné (PDF ou image)." };
  }

  const envoi = await televerserScan(fiche.id, fiche.numero, fichier);
  if ("erreur" in envoi) return { erreur: envoi.erreur };

  const supabase = createAdminClient();
  if (!supabase) return { erreur: "Supabase n'est pas configuré." };

  const { error } = await supabase
    .from(TABLE)
    .update({
      scan_chemin: envoi.chemin,
      scan_nom: fichier.name.slice(0, 200),
      scan_type: fichier.type,
      scan_taille: fichier.size,
      scan_ajoute_le: new Date().toISOString(),
      statut: "reussie",
    })
    .eq("id", fiche.id);

  if (error) {
    await supprimerFichierScan(envoi.chemin);
    return { erreur: `Association impossible : ${error.message}` };
  }

  await journaliser(session, ACTIONS.FICHE_SCAN, {
    tableCible: TABLE,
    ligneId: fiche.id,
    details: {
      numero: fiche.numero,
      fichier: fichier.name,
      statut_precedent: fiche.statut,
    },
  });

  revalidatePath("/fiches");
  revalidatePath("/admin");
  revalidatePath(`/fiches/${fiche.id}`);
  redirect(`/fiches/${fiche.id}?scan=1`);
}

/**
 * Retire le scan (erreur de fichier, mauvaise fiche…). Réservé à
 * l'administrateur. La fiche retrouve le statut qu'elle aurait sans scan.
 */
export async function retirerScanAction(formData: FormData) {
  const session = await lireSession();
  if (!session || session.role !== "admin") redirect("/fiches?erreur=droits");

  const id = String(formData.get("id") ?? "");
  const fiche = id ? await lireFiche(id) : null;
  if (!fiche) redirect("/fiches");
  if (!fiche.scan_chemin) redirect(`/fiches/${id}`);

  const supabase = createAdminClient();
  if (!supabase) redirect(`/fiches/${id}?erreur=config`);

  const { error } = await supabase
    .from(TABLE)
    .update({
      scan_chemin: null,
      scan_nom: null,
      scan_type: null,
      scan_taille: null,
      scan_ajoute_le: null,
      statut: fiche.signature_client ? "signee" : "brouillon",
    })
    .eq("id", id);

  if (error) redirect(`/fiches/${id}?erreur=scan`);

  await supprimerFichierScan(fiche.scan_chemin);

  await journaliser(session, ACTIONS.FICHE_SCAN_RETRAIT, {
    tableCible: TABLE,
    ligneId: id,
    details: { numero: fiche.numero, fichier: fiche.scan_nom },
  });

  revalidatePath("/fiches");
  revalidatePath("/admin");
  revalidatePath(`/fiches/${id}`);
  redirect(`/fiches/${id}?scan-retire=1`);
}

/* ------------------------------------------------------------- archivage */

/**
 * Une fiche n'est jamais supprimée : elle est archivée (réservé à
 * l'administrateur), et reste consultable dans l'onglet « Archivées ».
 */
export async function archiverFicheAction(formData: FormData) {
  await basculerArchive(formData, true);
}

export async function desarchiverFicheAction(formData: FormData) {
  await basculerArchive(formData, false);
}

async function basculerArchive(formData: FormData, archiver: boolean) {
  const session = await lireSession();
  if (!session || session.role !== "admin") redirect("/fiches?erreur=droits");

  const id = String(formData.get("id") ?? "");
  const fiche = id ? await lireFiche(id) : null;
  if (!fiche) redirect("/fiches");

  if (fiche.archivee !== archiver) {
    const supabase = createAdminClient();
    if (!supabase) redirect(`/fiches/${id}?erreur=config`);

    const { error } = await supabase
      .from(TABLE)
      .update({
        archivee: archiver,
        archivee_le: archiver ? new Date().toISOString() : null,
      })
      .eq("id", id);

    if (error) redirect(`/fiches/${id}?erreur=archive`);

    await journaliser(
      session,
      archiver ? ACTIONS.FICHE_ARCHIVAGE : ACTIONS.FICHE_DESARCHIVAGE,
      {
        tableCible: TABLE,
        ligneId: id,
        details: { numero: fiche.numero, societe: fiche.societe },
      },
    );
  }

  revalidatePath("/fiches");
  revalidatePath("/admin");
  revalidatePath(`/fiches/${id}`);
  redirect(archiver ? "/fiches?vue=archives&archivee=1" : `/fiches/${id}?desarchivee=1`);
}
