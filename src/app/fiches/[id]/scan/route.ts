import { lireFiche } from "@/lib/fiches";
import { lienScan } from "@/lib/scans";
import { lireSession } from "@/lib/session";

/**
 * Consultation du scan d'une fiche.
 *
 * Vérifie la session et le cloisonnement (un technicien ne voit que ses
 * fiches), puis redirige vers une URL signée Supabase valable 5 minutes.
 * Le lien de cette route peut donc être partagé sans exposer le fichier.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await lireSession();
  if (!session) return new Response("Non autorisé.", { status: 401 });

  const { id } = await params;
  const fiche = await lireFiche(id);
  if (
    !fiche ||
    !fiche.scan_chemin ||
    (session.role !== "admin" && fiche.technicien_id !== session.id)
  ) {
    return new Response("Scan introuvable.", { status: 404 });
  }

  const url = await lienScan(fiche.scan_chemin);
  if (!url) return new Response("Scan indisponible.", { status: 502 });

  return Response.redirect(url, 302);
}
