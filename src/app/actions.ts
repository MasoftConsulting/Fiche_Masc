"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase";
import { lireFiche, prochainNumero } from "@/lib/fiches";
import type { Fiche } from "@/lib/types";
import { televerserScan, supprimerFichierScan } from "@/lib/scans";
import { authentifierParCode, lireTechnicien } from "@/lib/techniciens";
import { emettreCode, verifierCode } from "@/lib/double-authentification";
import {
  estCodeAdmin,
  fermerDefi,
  fermerSession,
  lireDefi,
  lireSession,
  ouvrirDefi,
  ouvrirSession,
  sessionConfiguree,
  type Session,
} from "@/lib/session";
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

  // Première étape : le code d'accès désigne la personne. La session n'est
  // pas encore ouverte, elle attend le code envoyé par e-mail.
  let session: Session;
  let email: string | null;

  if (estCodeAdmin(code)) {
    session = { id: null, technicien: "Administrateur", role: "admin" };
    email = process.env.ADMIN_EMAIL?.trim() || null;
    if (!email) {
      return { erreur: "Adresse de l'administrateur non configurée (ADMIN_EMAIL)." };
    }
  } else {
    const technicien = await authentifierParCode(code);
    if (!technicien) return { erreur: "Code d'accès inconnu, désactivé ou expiré." };

    session = { id: technicien.id, technicien: technicien.nom, role: technicien.role };
    email = technicien.email;
    if (!email) {
      return {
        erreur:
          "Aucune adresse e-mail n'est associée à votre compte. Demandez à l'administrateur de la renseigner.",
      };
    }
  }

  const envoi = await emettreCode(email, session.id, session.technicien);
  if ("erreur" in envoi) return { erreur: envoi.erreur };

  const suite = String(formData.get("suite") ?? "/fiches");
  await ouvrirDefi({
    defiId: envoi.defiId,
    session,
    email,
    suite: suite.startsWith("/") && !suite.startsWith("//") ? suite : "/fiches",
  });
  redirect("/connexion/verification");
}

export async function verifierConnexion(
  _etat: EtatFormulaire,
  formData: FormData,
): Promise<EtatFormulaire> {
  const defi = await lireDefi();
  if (!defi) redirect("/connexion?expire=1");

  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return { erreur: "Saisissez les 6 chiffres reçus par e-mail." };

  const resultat = await verifierCode(defi.defiId, code);
  if ("erreur" in resultat) return { erreur: resultat.erreur };

  // Le compte a pu être désactivé pendant les quelques minutes d'attente.
  if (defi.session.id) {
    const technicien = await lireTechnicien(defi.session.id);
    if (!technicien?.actif) {
      await fermerDefi();
      return { erreur: "Ce compte a été désactivé." };
    }
  }

  await fermerDefi();
  await ouvrirSession(defi.session);
  await journaliser(defi.session, ACTIONS.SESSION_CONNEXION, {
    details: {
      role: defi.session.role,
      double_authentification: true,
      ...(defi.session.id ? {} : { origine: "code_amorcage" }),
    },
  });

  redirect(defi.suite);
}

export async function renvoyerCode(): Promise<EtatFormulaire> {
  const defi = await lireDefi();
  if (!defi) redirect("/connexion?expire=1");

  const envoi = await emettreCode(defi.email, defi.session.id, defi.session.technicien);
  if ("erreur" in envoi) return { erreur: envoi.erreur };

  await ouvrirDefi({ ...defi, defiId: envoi.defiId });
  return { message: "Un nouveau code vient d'être envoyé." };
}

export async function annulerConnexion() {
  await fermerDefi();
  redirect("/connexion");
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

/**
 * Technicien de la fiche : `technicien_id` décide qui la voit, `technicien`
 * est le nom imprimé.
 *
 * - L'administrateur choisit dans la liste un technicien actif. Le nom
 *   imprimé ne change que si l'on change de technicien : renommer un compte
 *   ne réécrit pas les fiches existantes.
 * - Un technicien ne peut ni attribuer ni réattribuer : une nouvelle fiche est
 *   la sienne, une fiche existante garde son technicien. Le champ envoyé par
 *   le formulaire est ignoré.
 */
async function technicienDeLaFiche(
  session: Session,
  formData: FormData,
  avant: Fiche | null,
): Promise<{ technicien_id: string | null; technicien: string | null } | { erreur: string }> {
  const inchange = avant && { technicien_id: avant.technicien_id, technicien: avant.technicien };

  if (session.role !== "admin") {
    return inchange || { technicien_id: session.id, technicien: session.technicien };
  }

  const choisi = texte(formData, "technicien_id");
  if (!choisi) {
    // Fiche ancienne, jamais attribuée : on la laisse telle quelle.
    return inchange || { erreur: "Choisissez le technicien de la fiche." };
  }
  if (inchange && choisi === avant.technicien_id) return inchange;

  const technicien = await lireTechnicien(choisi);
  if (!technicien?.actif) return { erreur: "Technicien introuvable ou désactivé." };
  return { technicien_id: technicien.id, technicien: technicien.nom };
}

/**
 * Sections 1 (informations générales) et 3 (matériel) : fixées par
 * l'administrateur au moment de l'affectation, non modifiables par le
 * technicien. L'affectation elle-même est gérée par technicienDeLaFiche.
 */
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

  if (
    id &&
    ficheExistante &&
    session.role !== "admin" &&
    ficheExistante.technicien_id !== session.id
  ) {
    return { erreur: "Cette fiche appartient à un autre technicien." };
  }

  // Une fiche signée par le client fait foi : seul un administrateur peut
  // encore la modifier. Revérifié ici car la page ne fait que masquer le
  // bouton, et une Server Action reste appelable directement.
  if (ficheExistante?.statut === "signee" && session.role !== "admin") {
    return { erreur: "Cette fiche est signée : seul un administrateur peut la modifier." };
  }

  // Fiche scannée ou archivée : plus aucune modification, même par
  // l'administrateur (le scan fait foi ; l'archive se consulte seulement).
  if (ficheExistante?.archivee) {
    return { erreur: "Cette fiche est archivée et ne peut plus être modifiée." };
  }
  if (ficheExistante?.statut === "reussie") {
    return {
      erreur: "Le scan de cette fiche a été associé : elle ne peut plus être modifiée.",
    };
  }

  // Seul l'administrateur crée les fiches ; le technicien y accède par affectation.
  if (!ficheExistante && session.role !== "admin") {
    return { erreur: "Seul l'administrateur peut créer une fiche." };
  }

  const affectation = await technicienDeLaFiche(session, formData, ficheExistante);
  if ("erreur" in affectation) return { erreur: affectation.erreur };

  const resultat = texte(formData, "resultat") as Resultat | null;
  const signatureClient = signature(formData, "signature_client");
  const signatureTechnicien = signature(formData, "signature_technicien");

  const statut = signatureClient ? "signee" : "brouillon";

  const valeurs = {
    // Références vers les référentiels. Nullables : le technicien peut
    // saisir une intervention ponctuelle sans sélectionner de client ou
    // d'équipement.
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
    technicien: affectation.technicien,
    technicien_id: affectation.technicien_id,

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

  if (ficheExistante && session.role !== "admin") {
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
      details: { numero, societe: valeurs.societe },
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
