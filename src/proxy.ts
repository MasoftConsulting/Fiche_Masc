import { NextResponse, type NextRequest } from "next/server";
import { SignJWT, jwtVerify } from "jose";
import { COOKIE_SESSION, DELAI_INACTIVITE_MINUTES } from "@/lib/inactivite";

/**
 * Garde d'accès globale.
 *
 * Tout ce qui n'est pas /connexion exige un cookie de session valide, et /admin
 * exige en plus le rôle administrateur : la requête d'un technicien est
 * refusée ici, avant même d'atteindre le layout. C'est la première des trois
 * barrières — le layout de /admin et chaque Server Action revérifient de leur
 * côté, car une Server Action est une route HTTP à part entière.
 *
 * Inactivité : le jeton expire 30 minutes après sa signature. Chaque requête
 * authentifiée (hors préchargement automatique de liens) le re-signe pour 30
 * nouvelles minutes. Sans requête pendant 30 minutes, la session est perdue.
 */

// /hors-ligne est mise en cache par le service worker à l'installation, avant
// toute session : elle doit rester joignable sans cookie.
const PUBLIC = ["/connexion", "/hors-ligne"];
const RESERVE_ADMIN = ["/admin"];

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();

  const jeton = request.cookies.get(COOKIE_SESSION)?.value;
  const secret = process.env.SESSION_SECRET;

  if (jeton && secret && secret.length >= 32) {
    try {
      const { payload } = await jwtVerify(jeton, new TextEncoder().encode(secret));
      // Session ouverte sans double authentification : traitée comme anonyme.
      if (payload.mfa !== true) throw new Error("mfa");

      if (RESERVE_ADMIN.some((p) => pathname.startsWith(p)) && payload.role !== "admin") {
        const refus = request.nextUrl.clone();
        refus.pathname = "/fiches";
        refus.search = "?erreur=droits";
        return NextResponse.redirect(refus);
      }

      const reponse = NextResponse.next();

      // Un préchargement de lien n'est pas une action de l'utilisateur : il ne
      // doit pas prolonger la session.
      const prechargement =
        request.headers.get("next-router-prefetch") === "1" ||
        request.headers.get("purpose") === "prefetch";

      if (!prechargement) {
        // On recopie TOUT le contenu du jeton (dont `mfa: true`, exigé
        // ci-dessus) : seules les dates d'émission et d'expiration changent.
        const { iat, exp, ...contenu } = payload;
        void iat;
        void exp;
        const nouveau = await new SignJWT(contenu)
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime(`${DELAI_INACTIVITE_MINUTES}m`)
          .sign(new TextEncoder().encode(secret));

        reponse.cookies.set(COOKIE_SESSION, nouveau, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: DELAI_INACTIVITE_MINUTES * 60,
        });
      }

      return reponse;
    } catch {
      // Signature invalide ou jeton expiré : on redirige comme un anonyme.
    }
  }

  const url = request.nextUrl.clone();
  url.pathname = "/connexion";
  // Mémorise la page demandée pour y revenir après la connexion.
  url.searchParams.set("suite", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  /*
   * Exclut les assets statiques et les routes internes de Next.
   *
   * `manifest.webmanifest` et `sw.js` doivent impérativement rester hors garde :
   * le navigateur les réclame sans cookie de session (le manifeste n'est envoyé
   * avec des identifiants que si le lien porte `crossorigin="use-credentials"`).
   * Redirigés vers /connexion, ils reviendraient en HTML — l'installation sur
   * l'écran d'accueil échouerait sans le moindre message d'erreur.
   */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)",
  ],
};
