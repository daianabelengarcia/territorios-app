/**
 * Aviso simple entre pantallas: cuando una importación guarda actividades,
 * los mapas vuelven a cargar sus datos.
 */
type Oyente = () => void;
const oyentes = new Set<Oyente>();

export function avisarCambioEntradas(): void {
  oyentes.forEach(o => o());
}

/** Se suscribe; devuelve la función para desuscribirse (sirve como cleanup de useEffect). */
export function alCambiarEntradas(o: Oyente): () => void {
  oyentes.add(o);
  return () => { oyentes.delete(o); };
}
