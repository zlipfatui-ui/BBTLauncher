const easing = "cubic-bezier(.16,1,.3,1)";
const running = new WeakMap<HTMLElement, Animation>();
export function resetMotion(element: HTMLElement) {
  running.get(element)?.cancel();
  running.delete(element);
  element.style.transform = "none";
  element.style.opacity = "1";
}
export const reduceMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

// Read the current painted position before cancelling: repeated clicks reverse in place.
export function move(
  element: HTMLElement,
  to: Keyframe,
  duration: number,
  from?: Keyframe,
  delay = 0,
): Promise<void> {
  const painted = getComputedStyle(element);
  const current: Keyframe = from ?? {
    opacity: painted.opacity,
    transform: painted.transform,
  };
  running.get(element)?.cancel();
  if (!element.animate || reduceMotion()) {
    Object.assign(element.style, to);
    return Promise.resolve();
  }
  const animation = element.animate([current, to], {
    duration,
    delay,
    easing,
    fill: "both",
  });
  running.set(element, animation);
  return animation.finished.then(
    () => {
      if (running.get(element) !== animation) return;
      Object.assign(element.style, to);
      animation.cancel();
      running.delete(element);
    },
    () => undefined,
  );
}

/** One-shot entrance that leaves no inline style behind, so CSS keeps control afterwards. */
export function rise(
  element: Element | null,
  from: Keyframe,
  duration: number,
  delay = 0,
): Promise<void> {
  if (!(element instanceof HTMLElement) || !element.animate || reduceMotion())
    return Promise.resolve();
  return element
    .animate([from, { opacity: 1, transform: "none" }], {
      duration,
      delay,
      easing,
      fill: "backwards",
    })
    .finished.then(
      () => undefined,
      () => undefined,
    );
}
