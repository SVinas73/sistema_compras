/**
 * Estado abierto/cerrado de los grupos del menú de la izquierda.
 *
 * Los grupos empiezan cerrados cada vez que se entra al sistema. Lo que el
 * usuario abre se recuerda sólo en esta pestaña (sessionStorage), y el login
 * borra todo, así que cada ingreso arranca con el menú cerrado.
 */
export const PREFIJO_GRUPO = "sc-grupo-";

export function cerrarGruposMenu() {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIJO_GRUPO)) sessionStorage.removeItem(k);
    localStorage.removeItem("sc-nav-compras"); // clave vieja: el grupo quedaba abierto para siempre
  } catch {
    /* almacenamiento bloqueado: igual arrancan cerrados */
  }
}
