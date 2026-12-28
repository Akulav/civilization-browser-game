// Quick tooltips: every `title` in the interface, shown by us at once and in our own hand, instead of by the browser after a second.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

const tip = signal<{ text: string; box: DOMRect } | null>(null);
let host: HTMLElement | null = null, text = "", timer = 0, last = 0;
function leave() {
  clearTimeout(timer);
  // The title goes back where it was, so that screen readers and the next visit find it.
  if (host && !host.hasAttribute("title") && text) host.setAttribute("title", text);
  if (tip.peek()) { tip.value = null; last = performance.now(); }
  host = null; text = "";
}
function enter(e: PointerEvent) {
  if (e.pointerType === "touch") return;
  const el = (e.target as Element).closest?.<HTMLElement>("[title]") ?? null, inside = host?.contains(e.target as Node);
  if (!el) { if (!inside) leave(); return; }
  if (el === host && !el.title) return;
  leave(); host = el; text = el.title;
  if (!text) { host = null; return; }
  el.removeAttribute("title");
  // The first takes a moment; moving on along a row of buttons shows the next at once.
  timer = window.setTimeout(() => { if (host?.isConnected) tip.value = { text, box: host.getBoundingClientRect() }; }, performance.now() - last < 400 ? 20 : 260);
}
addEventListener("pointerover", enter);
addEventListener("pointerdown", leave, true);
addEventListener("wheel", leave, { passive: true, capture: true });
addEventListener("keydown", leave, true);
document.addEventListener("pointerleave", leave);

export function Tips() {
  const t = tip.value, el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const d = el.current; if (!d || !t) return;
    const { width: w, height: h } = d.getBoundingClientRect(), b = t.box, m = 8;
    // Below what it explains if there is room, else above; never off the screen.
    const y = b.bottom + m + h < innerHeight ? b.bottom + m : b.top - m - h;
    d.style.left = `${Math.max(m, Math.min(innerWidth - w - m, b.left + b.width / 2 - w / 2))}px`; d.style.top = `${Math.max(m, y)}px`;
  }, [t]);
  // What it explains may vanish under the pointer, and then nothing tells us that the pointer left.
  useEffect(() => { if (!t) return; const i = setInterval(() => { if (!host?.isConnected) leave(); }, 250); return () => clearInterval(i); }, [t]);
  if (!t) return null;
  const [head, ...rest] = t.text.split("\n");
  return <div class="quick" role="tooltip" ref={el}>{rest.length ? <><b>{head}</b>{rest.map((r, i) => <div key={i}>{r}</div>)}</> : head}</div>;
}
