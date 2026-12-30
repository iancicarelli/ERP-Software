// Nexo solo tiene modo claro. Reflex recuerda el tema en `localStorage` y lo usa
// antes que el de la aplicación: quien eligió "dark" cuando había selector se
// quedaría a oscuras. Esto corre antes de que Reflex lo lea.
try {
  localStorage.setItem("theme", "light");
} catch {
  // Sin almacenamiento tampoco hay un tema guardado.
}
