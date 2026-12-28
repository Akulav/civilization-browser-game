// Small shared pieces of interface.
import { Component, type ComponentChildren, type JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { play } from "../audio/audio";
import { errorText } from "../state";
import { iconName, iconPath } from "./icons";
import { artMarkup, hasArt } from "./art";

export function Icon({ id, size = 18, color, title }: { id: string; size?: number; color?: string; title?: string }) {
  const art = color ? "" : iconName(id);
  if (art && hasArt(art)) return <svg class="icon art" width={size} height={size} viewBox="0 0 24 24" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} dangerouslySetInnerHTML={{ __html: artMarkup(art) }} />;
  return <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill={color ?? "currentColor"} fill-rule="evenodd" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}><path d={iconPath(id)} /></svg>;
}
export const YIELDS = ["food", "production", "gold", "science", "culture", "influence"] as const;
export type YieldId = (typeof YIELDS)[number];
export const YNAME: Record<string, string> = { food: "Food", production: "Production", gold: "Gold", science: "Science", culture: "Culture", influence: "Influence" };
/** Amounts travel as hundredths. */
export const num = (v: number) => { const n = v / 100; return Math.abs(n) >= 100 || Number.isInteger(n) ? Math.round(n).toLocaleString() : n.toFixed(1); };
export const signed = (v: number) => (v >= 0 ? "+" : "−") + num(Math.abs(v));
export function Y({ id, v, plus }: { id: YieldId; v: number; plus?: boolean }) {
  return <span class={`y y-${id}`} title={YNAME[id]}><Icon id={id} size={15} />{plus ? signed(v) : num(v)}</span>;
}
export function YieldRow({ y, plus = true }: { y: number[]; plus?: boolean }) {
  return <span class="yrow">{YIELDS.map((id, i) => (y[i] ? <Y key={id} id={id} v={y[i]} plus={plus} /> : null))}</span>;
}
/** Whole-number yields as written in the data packs. */
export const YieldMap = ({ y }: { y: Partial<Record<YieldId, number>> }) => <YieldRow y={YIELDS.map((k) => (y[k] ?? 0) * 100)} />;

type BtnProps = Omit<JSX.IntrinsicElements["button"], "icon" | "size"> & { kind?: "main" | "plain" | "danger" | "ghost"; icon?: string; small?: boolean; sound?: Parameters<typeof play>[0] | null };
export function Btn({ kind = "plain", icon, small, sound = "click", children, onClick, class: cls, ...rest }: BtnProps) {
  return <button type="button" {...rest} class={`btn ${kind}${small ? " small" : ""}${children ? "" : " only"} ${cls ?? ""}`} onClick={(e) => { if (sound) play(sound); (onClick as any)?.(e); }}>{icon && <Icon id={icon} size={small ? 15 : 18} />}{children}</button>;
}
export const Bar = ({ pct, color, label }: { pct: number; color?: string; label?: string }) => <span class="bar" role="img" aria-label={label ?? `${Math.round(pct)}%`}><i style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></span>;

export function Sheet({ title, icon, onClose, children, wide, tools }: { title: string; icon?: string; onClose: () => void; children: ComponentChildren; wide?: boolean; tools?: ComponentChildren }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { play("open"); const was = document.activeElement as HTMLElement | null; ref.current?.focus(); return () => { play("close"); was?.focus?.(); }; }, []);
  return (
    <div class="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section class={`sheet${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <header class="motif">{icon && <Icon id={icon} size={24} />}<h2>{title}</h2><div class="grow" />{tools}<Btn kind="ghost" icon="close" aria-label="Close" sound={null} onClick={onClose} /></header>
        <div class="sheet-body">{children}</div>
      </section>
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string, string?][]; value: T; onChange: (t: T) => void }) {
  return <div class="tabs" role="tablist">{tabs.map(([id, label, icon]) => <button key={id} type="button" role="tab" aria-selected={id === value} onClick={() => { play("click"); onChange(id); }}>{icon && <Icon id={icon} size={16} />}{label}</button>)}</div>;
}
export const Toggle = ({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ComponentChildren }) => <label class="toggle"><input type="checkbox" checked={on} onChange={(e) => { play("click"); onChange(e.currentTarget.checked); }} /><span class="knob" />{children}</label>;
/** Keeps a fault inside one part of the screen: that part goes away, the rest of the game stays. It gets another try whenever `again` changes. */
export class Guard extends Component<{ again?: unknown; children: ComponentChildren }, { bad: boolean }> {
  state = { bad: false };
  componentDidCatch(e: unknown) { console.error(e); this.setState({ bad: true }); }
  componentDidUpdate(was: { again?: unknown }) { if (this.state.bad && was.again !== this.props.again) this.setState({ bad: false }); }
  render() { return this.state.bad ? null : this.props.children; }
}
export const Empty = ({ children }: { children: ComponentChildren }) => <p class="empty">{children}</p>;

/** Loads data whenever `deps` change. */
export function useLoad<T>(f: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; reload: () => void } {
  const [s, set] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [n, bump] = useState(0);
  useEffect(() => {
    let live = true;
    f().then((data) => live && set({ data, error: null }), (e) => live && set((x) => ({ data: x.data, error: errorText(e) })));
    return () => { live = false; };
  }, [...deps, n]);
  return { ...s, reload: () => bump((x) => x + 1) };
}
export const ago = (ms: number) => { const m = Math.max(0, Date.now() - ms) / 60000; return m < 1 ? "just now" : m < 60 ? `${Math.floor(m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };

const flags = new Map<string, string>();
/** The address of a civilization's flag, drawn from the SVG in its data file. */
export function flagUrl(c?: { id: string; flag?: string } | null): string | null {
  if (!c?.flag) return null;
  let u = flags.get(c.flag);
  if (!u) flags.set(c.flag, (u = `data:image/svg+xml,${encodeURIComponent(c.flag)}`));
  return u;
}
export function Flag({ civ, big }: { civ?: { id: string; name: string; flag?: string } | null; big?: boolean }) {
  const u = flagUrl(civ);
  return u ? <img class={big ? "flag big" : "flag"} src={u} alt={`Flag: ${civ!.name}`} draggable={false} /> : null;
}
