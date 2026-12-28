import "@fontsource/alegreya-sans/latin-400.css"; import "@fontsource/alegreya-sans/latin-500.css"; import "@fontsource/alegreya-sans/latin-700.css"; import "@fontsource/alegreya-sans/latin-800.css";
import "@fontsource/alegreya/latin-700.css"; import "@fontsource/alegreya/latin-800.css"; import "@fontsource/alegreya-sans-sc/latin-700.css";
import "./ui/style.css";
import { render } from "preact";
import { wake } from "./audio/audio";
import { dismiss, me, route, start, toasts, unlocked } from "./state";
import { Btn, Icon } from "./ui/bits";
import { Match } from "./ui/match";
import { Tips } from "./ui/tips";
import { Front } from "./ui/menu";
import { Replay } from "./ui/replay";

function App() {
  const { page, id } = route.value, a = unlocked.value[0];
  return <>
    {me.value && page === "match" ? <Match key={id} /> : me.value && page === "replay" ? <Replay key={id} /> : <Front />}
    {a && <div class="trophy" role="status" key={a.id}><span class={`medal ${a.tier}`}><Icon id={a.icon} size={26} /></span><div><b>{a.name}</b><div class="small">{a.desc}</div></div></div>}
    <div class="toasts" role="status">{toasts.value.map((t) => <div class={`toast ${t.kind}`} key={t.id}><span>{t.text}</span>{t.action && <Btn small kind="main" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</Btn>}<Btn small kind="ghost" icon="close" aria-label="Dismiss" sound={null} onClick={() => dismiss(t.id)} /></div>)}</div>
    <Tips />
  </>;
}
addEventListener("pointerdown", wake);
addEventListener("keydown", wake);
render(<App />, document.getElementById("app")!);
void start();
