import "server-only";
import { createAdminClient } from "./supabase";

/**
 * Scans des fiches papier.
 *
 * Les fichiers sont rangés dans un bucket Storage privé : jamais d'URL
 * publique. Pour consulter un scan, le serveur vérifie les droits puis génère
 * une URL signée de courte durée (voir /fiches/[id]/scan).
 */

export const BUCKET_SCANS = "scans";

/**
 * Taille maximale d'un scan. Les requêtes vers une fonction Vercel sont
 * plafonnées à ~4,5 Mo : 4 Mo laisse de la marge pour le reste du formulaire.
 */
export const TAILLE_MAX_SCAN = 4 * 1024 * 1024;

export const TYPES_SCAN: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Durée de validité d'un lien de consultation (secondes). */
const DUREE_LIEN = 60 * 5;

/** Crée le bucket s'il n'existe pas encore (filet si la migration n'a pas été jouée). */
async function assurerBucket(supabase: NonNullable<ReturnType<typeof createAdminClient>>) {
  const { data } = await supabase.storage.getBucket(BUCKET_SCANS);
  if (data) return;
  const { error } = await supabase.storage.createBucket(BUCKET_SCANS, {
    public: false,
    fileSizeLimit: TAILLE_MAX_SCAN,
    allowedMimeTypes: Object.keys(TYPES_SCAN),
  });
  if (error && !/already exists/i.test(error.message)) {
    console.error("[scans] createBucket", error.message);
  }
}

export async function televerserScan(
  ficheId: string,
  numero: string,
  fichier: File,
): Promise<{ chemin: string } | { erreur: string }> {
  const supabase = createAdminClient();
  if (!supabase) return { erreur: "Supabase n'est pas configuré." };

  const extension = TYPES_SCAN[fichier.type];
  if (!extension) return { erreur: "Format non accepté : PDF, JPEG, PNG ou WebP uniquement." };
  if (fichier.size === 0) return { erreur: "Le fichier est vide." };
  if (fichier.size > TAILLE_MAX_SCAN) return { erreur: "Le fichier dépasse 4 Mo." };

  await assurerBucket(supabase);

  // Un chemin unique par envoi : jamais d'écrasement silencieux d'un scan.
  const horodatage = new Date().toISOString().replace(/[:.]/g, "-");
  const chemin = `${ficheId}/${numero}_${horodatage}.${extension}`;

  const { error } = await supabase.storage
    .from(BUCKET_SCANS)
    .upload(chemin, fichier, { contentType: fichier.type, upsert: false });

  if (error) {
    console.error("[scans] upload", error.message);
    return { erreur: `Envoi du scan impossible : ${error.message}` };
  }
  return { chemin };
}

export async function lienScan(chemin: string): Promise<string | null> {
  const supabase = createAdminClient();
  if (!supabase) return null;

  const { data, error } = await supabase.storage
    .from(BUCKET_SCANS)
    .createSignedUrl(chemin, DUREE_LIEN);

  if (error || !data) {
    if (error) console.error("[scans] createSignedUrl", error.message);
    return null;
  }
  return data.signedUrl;
}

export async function supprimerFichierScan(chemin: string) {
  const supabase = createAdminClient();
  if (!supabase) return;
  const { error } = await supabase.storage.from(BUCKET_SCANS).remove([chemin]);
  if (error) console.error("[scans] remove", error.message);
}
