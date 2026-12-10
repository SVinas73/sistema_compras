import { NextResponse, type NextRequest } from "next/server";

// Chequeo optimista: sin cookie de sesión, al login. La autorización real
// la hace el backend en cada pedido a /api.
export function proxy(req: NextRequest) {
  const tiene = req.cookies.has("sc_sesion");
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith("/login")) {
    return NextResponse.next();
  }
  if (!tiene) {
    const url = new URL("/login", req.url);
    if (pathname !== "/") url.searchParams.set("volver", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next|favicon|icon|.*\\.(?:svg|png|jpg|ico|webp|woff2?)$).*)"],
};
