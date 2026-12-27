/** Disco Fever greets every new deprojection with a sweep of mirror-ball light. */
export function celebrate(event) {
  if (event.detail?.restoring || document.body.dataset.palette !== 'fever' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelector('.fever-lights')?.remove();
  const lights = document.createElement('div');
  lights.className = 'fever-lights';
  lights.setAttribute('aria-hidden', 'true');
  document.body.append(lights);
  setTimeout(() => lights.remove(), 2600);
}
